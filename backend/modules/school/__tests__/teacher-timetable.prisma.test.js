const mockState = { tenants: new Map() };

jest.mock('../../../config/prisma.client', () => ({
  __stub: false,
  tenant: {
    findUnique: jest.fn(async ({ where = {} } = {}) => {
      if (where.schoolId) return mockState.tenants.get(where.schoolId) || null;
      return [...mockState.tenants.values()].find((tenant) => tenant.id === where.id) || null;
    }),
    update: jest.fn(async ({ where, data }) => {
      const tenant = [...mockState.tenants.values()].find((record) => record.id === where.id);
      if (!tenant) throw new Error('Tenant not found');
      Object.assign(tenant, data);
      return tenant;
    }),
  },
}));
jest.mock('../../../firebase.core', () => ({
  isFirebaseCoreMode: jest.fn(() => false),
}));
jest.mock('../../../firebase.data', () => ({
  isFirebaseDataConfigured: jest.fn(() => false),
}));

const prisma = require('../../../config/prisma.client');
const schoolService = require('../school.service');

const SCHOOL_ID = 'prisma-timetable-school';
const OTHER_SCHOOL_ID = 'prisma-other-timetable-school';
const TENANT_ID = 'tenant-internal-prisma-a';
const OTHER_TENANT_ID = 'tenant-internal-prisma-b';

function createTenant(id, schoolId) {
  return {
    id,
    schoolId,
    name: 'Prisma Timetable School',
    academicStructure: { timetable: [] },
    academicYears: [],
    terms: [],
    subjects: [{ id: `${schoolId}-math`, name: 'Mathematics' }],
    classes: [{
      id: `${schoolId}-class-a`,
      classId: 'class-a',
      name: 'Class A',
      teacherIds: ['T-PRISMA-1'],
      status: 'active',
    }],
    users: [{
      id: `${schoolId}-teacher-user`,
      tenantId: id,
      email: `${schoolId}-teacher@school.test`,
      teacherId: 'T-PRISMA-1',
      status: 'active',
      metadata: {
        teacherId: 'T-PRISMA-1',
        assignedClasses: ['class-a'],
        assignedSubjects: ['Mathematics'],
      },
      roles: [{ role: { name: 'teacher' } }],
    }],
  };
}

const authority = {
  userId: 'authority-user-a',
  roles: ['school_authority'],
  tenantId: TENANT_ID,
};
const otherAuthority = {
  userId: 'authority-user-b',
  roles: ['school_authority'],
  tenantId: OTHER_TENANT_ID,
};
const teacher = {
  userId: `${SCHOOL_ID}-teacher-user`,
  teacherId: 'T-PRISMA-1',
  email: `${SCHOOL_ID}-teacher@school.test`,
  roles: ['teacher'],
  tenantId: TENANT_ID,
};

function timetableEntry(overrides = {}) {
  return {
    dayOfWeek: 'Monday',
    startTime: '08:00',
    endTime: '09:00',
    classId: 'class-a',
    teacherId: 'T-PRISMA-1',
    subject: 'Mathematics',
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockState.tenants = new Map([
    [SCHOOL_ID, createTenant(TENANT_ID, SCHOOL_ID)],
    [OTHER_SCHOOL_ID, createTenant(OTHER_TENANT_ID, OTHER_SCHOOL_ID)],
  ]);
});

test('maps internal Tenant.id to public schoolId for Authority create, edit, and delete', async () => {
  const created = await schoolService.createTimetableEntry(
    SCHOOL_ID,
    timetableEntry(),
    authority,
  );
  expect(mockState.tenants.get(SCHOOL_ID).academicStructure.timetable).toEqual([
    expect.objectContaining({ id: created.id, subject: 'Mathematics' }),
  ]);

  const updated = await schoolService.updateTimetableEntry(
    SCHOOL_ID,
    created.id,
    { ...created, classroom: 'Room 21' },
    authority,
  );
  expect(updated.classroom).toBe('Room 21');

  const deleted = await schoolService.deleteTimetableEntry(SCHOOL_ID, created.id, authority);
  expect(deleted.id).toBe(created.id);
  expect(mockState.tenants.get(SCHOOL_ID).academicStructure.timetable).toEqual([]);
  expect(prisma.tenant.update.mock.calls.map(([query]) => query.where)).toEqual([
    { id: TENANT_ID },
    { id: TENANT_ID },
    { id: TENANT_ID },
  ]);
});

test('rejects another school Authority and rejects using public schoolId as the Prisma tenant identity', async () => {
  const created = await schoolService.createTimetableEntry(
    SCHOOL_ID,
    timetableEntry(),
    authority,
  );

  await expect(schoolService.createTimetableEntry(
    SCHOOL_ID,
    timetableEntry({ dayOfWeek: 'Tuesday' }),
    otherAuthority,
  )).rejects.toMatchObject({ statusCode: 403 });
  await expect(schoolService.updateTimetableEntry(
    SCHOOL_ID,
    created.id,
    { ...created, classroom: 'Other school' },
    otherAuthority,
  )).rejects.toMatchObject({ statusCode: 403 });
  await expect(schoolService.deleteTimetableEntry(
    SCHOOL_ID,
    created.id,
    otherAuthority,
  )).rejects.toMatchObject({ statusCode: 403 });
  await expect(schoolService.createTimetableEntry(
    SCHOOL_ID,
    timetableEntry({ dayOfWeek: 'Wednesday' }),
    { ...authority, tenantId: SCHOOL_ID },
  )).rejects.toMatchObject({ statusCode: 403 });

  expect(mockState.tenants.get(SCHOOL_ID).academicStructure.timetable).toEqual([
    expect.objectContaining({ id: created.id, classroom: null }),
  ]);
  expect(prisma.tenant.update).toHaveBeenCalledTimes(1);
});

test('Teachers can read assigned entries but cannot create, edit, or delete them', async () => {
  const created = await schoolService.createTimetableEntry(
    SCHOOL_ID,
    timetableEntry(),
    authority,
  );
  const result = await schoolService.listTeacherTimetable(SCHOOL_ID, teacher);
  expect(result.entries).toEqual([expect.objectContaining({ id: created.id })]);

  await expect(schoolService.createTimetableEntry(
    SCHOOL_ID,
    timetableEntry({ dayOfWeek: 'Tuesday' }),
    teacher,
  )).rejects.toMatchObject({ statusCode: 403 });
  await expect(schoolService.updateTimetableEntry(
    SCHOOL_ID,
    created.id,
    { ...created, classroom: 'Room 30' },
    teacher,
  )).rejects.toMatchObject({ statusCode: 403 });
  await expect(schoolService.deleteTimetableEntry(SCHOOL_ID, created.id, teacher))
    .rejects.toMatchObject({ statusCode: 403 });
});
