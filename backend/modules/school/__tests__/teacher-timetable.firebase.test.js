const mockState = { school: null };

jest.mock('../../../firebase.core', () => ({
  isFirebaseCoreMode: jest.fn(() => true),
  getSchoolAggregate: jest.fn(async (schoolId) => (
    mockState.school?.schoolId === schoolId ? mockState.school : null
  )),
  getTenant: jest.fn(async (schoolId) => (
    mockState.school?.schoolId === schoolId ? mockState.school : null
  )),
  saveTenant: jest.fn(async (schoolId, updates) => {
    if (mockState.school?.schoolId !== schoolId) throw new Error('School not found');
    Object.assign(mockState.school, updates);
    return mockState.school;
  }),
}));
jest.mock('../../../firebase.data', () => ({
  isFirebaseDataConfigured: jest.fn(() => false),
}));
jest.mock('../../../config/prisma.client', () => null);

const firebaseCore = require('../../../firebase.core');
const schoolService = require('../school.service');

const SCHOOL_ID = 'firebase-timetable-school';
const OTHER_SCHOOL_ID = 'firebase-other-timetable-school';
const authority = {
  userId: `${SCHOOL_ID}:authority`,
  roles: ['school_authority'],
  tenantId: SCHOOL_ID,
};
const teacher = {
  userId: `${SCHOOL_ID}:teacher`,
  teacherId: 'T-FIREBASE-1',
  roles: ['teacher'],
  tenantId: SCHOOL_ID,
};

function createSchool() {
  return {
    id: SCHOOL_ID,
    schoolId: SCHOOL_ID,
    schoolStatus: 'active',
    subscriptionStatus: 'active',
    academicStructure: { timetable: [] },
    academicYears: [],
    terms: [],
    classes: [{ id: 'class-a', classId: 'class-a', name: 'Class A' }],
    teachers: [{
      id: `${SCHOOL_ID}:T-FIREBASE-1`,
      teacherId: 'T-FIREBASE-1',
      email: 'teacher@firebase.test',
      username: 'teacher@firebase.test',
      assignedClasses: ['class-a'],
      assignedSubjects: ['Mathematics'],
      status: 'active',
    }],
    users: [],
  };
}

function timetableEntry(overrides = {}) {
  return {
    dayOfWeek: 'Monday',
    startTime: '08:00',
    endTime: '09:00',
    classId: 'class-a',
    teacherId: 'T-FIREBASE-1',
    subject: 'Mathematics',
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockState.school = createSchool();
});

test('Firebase Authority create, edit, and delete keep public school-ID authorization', async () => {
  const created = await schoolService.createTimetableEntry(
    SCHOOL_ID,
    timetableEntry(),
    authority,
  );
  const updated = await schoolService.updateTimetableEntry(
    SCHOOL_ID,
    created.id,
    { ...created, classroom: 'Room 8' },
    authority,
  );
  expect(updated.classroom).toBe('Room 8');

  const deleted = await schoolService.deleteTimetableEntry(SCHOOL_ID, created.id, authority);
  expect(deleted.id).toBe(created.id);
  expect(mockState.school.academicStructure.timetable).toEqual([]);
  expect(firebaseCore.saveTenant).toHaveBeenCalledTimes(3);
});

test('Firebase rejects cross-school Authority writes and keeps Teachers read-only', async () => {
  await expect(schoolService.createTimetableEntry(
    SCHOOL_ID,
    timetableEntry(),
    { ...authority, tenantId: OTHER_SCHOOL_ID },
  )).rejects.toMatchObject({ statusCode: 403 });

  await expect(schoolService.createTimetableEntry(
    SCHOOL_ID,
    timetableEntry(),
    teacher,
  )).rejects.toMatchObject({ statusCode: 403 });
  expect(firebaseCore.saveTenant).not.toHaveBeenCalled();
});
