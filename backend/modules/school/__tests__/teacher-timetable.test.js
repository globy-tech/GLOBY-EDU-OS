const useIsolatedSchoolStore = require('./isolated-school-store');
const cleanupIsolatedSchoolStore = useIsolatedSchoolStore();
const schoolService = require('../school.service');
const { loadSchoolData, saveSchoolData } = require('../fallback.school');

const SCHOOL_ID = 'timetable-school';
const OTHER_SCHOOL_ID = 'other-timetable-school';

function createSchool(schoolId) {
  return {
    id: schoolId,
    schoolId,
    name: 'Timetable Test School',
    status: 'active',
    schoolStatus: 'active',
    subscriptionStatus: 'active',
    timezone: 'UTC',
    academicYear: '2026/2027',
    currentTerm: 'Term 1',
    academicStructure: { timetable: [] },
    academicYears: [
      { id: 'ay-2026', label: '2026/2027', status: 'active' },
    ],
    terms: [
      { id: 'term-1', label: 'Term 1', academicYearId: 'ay-2026', status: 'active' },
    ],
    subjects: [
      { id: 'subject-math', name: 'Mathematics', code: 'MATH' },
    ],
    classes: [
      { classId: 'class-a', id: 'class-a', name: 'Class A', teacherId: 'T-001', teacherIds: ['T-001'], status: 'active' },
    ],
    teachers: [
      { teacherId: 'T-001', id: 'teacher-1', username: 'teacher-1', email: 'teacher-1@school.test', fullName: 'Teacher One', assignedClasses: ['class-a'], assignedSubjects: ['Mathematics'], status: 'active' },
    ],
    students: [],
    users: [
      { username: 'authority@school.test', email: 'authority@school.test', role: 'school_authority', status: 'active', tenantId: schoolId },
      { username: 'teacher-1', email: 'teacher-1@school.test', teacherId: 'T-001', role: 'teacher', status: 'active', tenantId: schoolId, assignedSubjects: ['Mathematics'] },
    ],
  };
}

const authority = { userId: `${SCHOOL_ID}:authority@school.test`, username: 'authority@school.test', tenantId: SCHOOL_ID, schoolId: SCHOOL_ID, roles: ['school_authority'] };
const teacher = { userId: `${SCHOOL_ID}:teacher-1`, username: 'teacher-1', email: 'teacher-1@school.test', tenantId: SCHOOL_ID, schoolId: SCHOOL_ID, roles: ['teacher'], teacherId: 'T-001' };

beforeEach(() => {
  global.__workspaceSnapshot = [createSchool(SCHOOL_ID), createSchool(OTHER_SCHOOL_ID)];
  saveSchoolData(global.__workspaceSnapshot);
});

afterEach(() => {
  delete global.__workspaceSnapshot;
});

afterAll(() => {
  cleanupIsolatedSchoolStore();
});

describe('Teacher timetable', () => {
  test('Authority creates a timetable entry and the assigned Teacher retrieves it', async () => {
    const entry = await schoolService.createTimetableEntry(SCHOOL_ID, {
      dayOfWeek: 'Monday',
      startTime: '08:00',
      endTime: '09:00',
      classId: 'class-a',
      teacherId: 'T-001',
      subject: 'Mathematics',
      classroom: 'Room 12',
      academicYearId: 'ay-2026',
      termId: 'term-1',
    }, authority);

    expect(entry).toMatchObject({
      dayOfWeek: 'Monday',
      startTime: '08:00',
      endTime: '09:00',
      classId: 'class-a',
      teacherId: 'T-001',
      subject: 'Mathematics',
      classroom: 'Room 12',
    });

    const result = await schoolService.listTeacherTimetable(SCHOOL_ID, teacher, {
      academicYearId: 'ay-2026',
      termId: 'term-1',
    });
    expect(result.entries).toEqual([expect.objectContaining({ id: entry.id, subject: 'Mathematics' })]);
  });

  test('rejects cross-school access and Teacher timetable modification', async () => {
    await expect(schoolService.createTimetableEntry(SCHOOL_ID, {
      dayOfWeek: 'Tuesday',
      startTime: '09:00',
      endTime: '10:00',
      classId: 'class-a',
      teacherId: 'T-001',
      subject: 'Mathematics',
    }, { ...authority, tenantId: OTHER_SCHOOL_ID, schoolId: OTHER_SCHOOL_ID }))
      .rejects.toMatchObject({ statusCode: 403 });

    await expect(schoolService.createTimetableEntry(SCHOOL_ID, {
      dayOfWeek: 'Tuesday',
      startTime: '09:00',
      endTime: '10:00',
      classId: 'class-a',
      teacherId: 'T-001',
      subject: 'Mathematics',
    }, teacher)).rejects.toMatchObject({ statusCode: 403 });
  });

  test('filters by academic year, term and effective week and rejects invalid periods', async () => {
    await schoolService.createTimetableEntry(SCHOOL_ID, {
      dayOfWeek: 'Wednesday',
      startTime: '10:00',
      endTime: '11:00',
      classId: 'class-a',
      teacherId: 'T-001',
      subject: 'Mathematics',
      academicYearId: 'ay-2026',
      termId: 'term-1',
      effectiveFrom: '2026-12-01',
      effectiveTo: '2026-12-31',
    }, authority);

    await expect(schoolService.createTimetableEntry(SCHOOL_ID, {
      dayOfWeek: 'Wednesday',
      startTime: '11:00',
      endTime: '10:00',
      classId: 'class-a',
      teacherId: 'T-001',
      subject: 'Mathematics',
    }, authority)).rejects.toThrow(/later than startTime/i);

    const inWeek = await schoolService.listTeacherTimetable(SCHOOL_ID, teacher, { weekStart: '2026-12-07' });
    expect(inWeek.entries).toHaveLength(1);
    const outsideWeek = await schoolService.listTeacherTimetable(SCHOOL_ID, teacher, { weekStart: '2027-01-04' });
    expect(outsideWeek.entries).toHaveLength(0);
  });

  test('returns an empty timetable without fabricating lessons', async () => {
    const result = await schoolService.listTeacherTimetable(SCHOOL_ID, teacher, {});
    expect(result.entries).toEqual([]);
  });

  test('updates and deletes only existing timetable entries', async () => {
    const entry = await schoolService.createTimetableEntry(SCHOOL_ID, {
      dayOfWeek: 'Thursday',
      startTime: '08:30',
      endTime: '09:30',
      classId: 'class-a',
      teacherId: 'T-001',
      subject: 'Mathematics',
    }, authority);
    const updated = await schoolService.updateTimetableEntry(SCHOOL_ID, entry.id, {
      ...entry,
      classroom: 'Room 20',
    }, authority);
    expect(updated.classroom).toBe('Room 20');
    await expect(schoolService.updateTimetableEntry(SCHOOL_ID, 'missing', entry, authority))
      .rejects.toMatchObject({ statusCode: 404 });
    const deleted = await schoolService.deleteTimetableEntry(SCHOOL_ID, entry.id, authority);
    expect(deleted.id).toBe(entry.id);
  });
});
