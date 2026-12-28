jest.mock('../../../firebase.data', () => ({ isFirebaseDataConfigured: () => false }));
jest.mock('../../../config/prisma.client', () => ({ __stub: true }));
jest.mock('../../../firebase.core', () => ({
  isFirebaseCoreMode: () => false,
  getMaintenanceMode: jest.fn().mockResolvedValue(false),
}));

const jwt = require('jsonwebtoken');
const useIsolatedSchoolStore = require('./isolated-school-store');
const cleanupIsolatedSchoolStore = useIsolatedSchoolStore();
const { signAccessToken } = require('../../auth/utils/token');
const authConfig = require('../../../config/auth.config');
const schoolService = require('../school.service');
const schoolRouter = require('../school.controller');

const SCHOOL_ID = 'academic-route-qa-school';
const OTHER_SCHOOL_ID = 'academic-route-other-school';
const academicTypes = [
  'academic-years',
  'terms',
  'semesters',
  'departments',
  'streams',
  'subjects',
  'classes',
];

function createSchool(schoolId) {
  const isPrimary = schoolId === SCHOOL_ID;
  return {
    id: schoolId,
    schoolId,
    name: 'Isolated Academic QA School',
    status: 'active',
    schoolStatus: 'active',
    subscriptionStatus: 'active',
    timezone: 'UTC',
    users: isPrimary ? [
      { username: 'authority', role: 'school_authority', status: 'active', emailVerified: true },
      { username: 'teacher-a', role: 'teacher', status: 'active', emailVerified: true },
      { username: 'student-a', role: 'student', status: 'active', emailVerified: true },
    ] : [],
    academicYears: isPrimary ? [{ id: 'year-1', name: '2026/2027', code: 'AY26', status: 'active' }] : [],
    terms: isPrimary ? [{ id: 'term-1', name: 'Term 1', status: 'active' }] : [],
    semesters: isPrimary ? [{ id: 'semester-1', name: 'Semester 1', status: 'active' }] : [],
    departments: isPrimary ? [{ id: 'department-1', name: 'Sciences', status: 'active' }] : [],
    streams: isPrimary ? [{ id: 'stream-1', name: 'Blue', status: 'active' }] : [],
    subjects: isPrimary ? [{ id: 'subject-1', name: 'Mathematics', code: 'MATH', status: 'active' }] : [],
    classes: isPrimary ? [
      {
        id: 'class-a',
        classId: 'class-a',
        name: 'Class A',
        teacherId: 'teacher-a',
        status: 'active',
        students: [{ studentId: 'student-secret', fullName: 'Restricted Student Name' }],
        administrativeNotes: 'Restricted administrative value',
      },
      { id: 'class-b', classId: 'class-b', name: 'Class B', teacherId: 'teacher-b', status: 'active' },
    ] : [],
    teachers: isPrimary ? [{
      teacherId: 'teacher-a',
      username: 'teacher-a',
      assignedClasses: ['class-a'],
      email: 'restricted-teacher@example.invalid',
    }] : [],
    students: isPrimary ? [{
      studentId: 'student-a',
      fullName: 'Restricted Student Name',
      email: 'restricted-student@example.invalid',
      classId: 'class-a',
    }] : [],
  };
}

function getRouteStack(path) {
  const layer = schoolRouter.stack.find((entry) => entry.route?.path === path && entry.route.methods.get);
  if (!layer) throw new Error(`GET route not found: ${path}`);
  return layer.route.stack;
}

function createResponse() {
  const res = {
    status: jest.fn(),
    json: jest.fn(),
  };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
}

function createRequest(role, schoolId = SCHOOL_ID, { expired = false } = {}) {
  const username = role === 'school_authority' ? 'authority' : role === 'teacher' ? 'teacher-a' : 'student-a';
  const payload = {
    userId: `${SCHOOL_ID}:${username}`,
    username,
    tenantId: SCHOOL_ID,
    schoolId: SCHOOL_ID,
    roles: [role],
    status: 'active',
    platformAdmin: false,
  };
  const token = expired
    ? jwt.sign(payload, authConfig.jwt.accessTokenSecret, { expiresIn: -1 })
    : signAccessToken(payload);

  return {
    params: { schoolId },
    query: {},
    body: {},
    path: '/academic-dashboard',
    headers: { authorization: `Bearer ${token}`, host: 'localhost' },
  };
}

async function dispatch(path, req) {
  const stack = getRouteStack(path);
  const res = createResponse();
  const run = async (index) => {
    if (index >= stack.length) return;
    return stack[index].handle(req, res, (error) => {
      if (error) throw error;
      return run(index + 1);
    });
  };
  await run(0);
  return res;
}

beforeEach(() => {
  global.__workspaceSnapshot = [createSchool(SCHOOL_ID), createSchool(OTHER_SCHOOL_ID)];
});

afterEach(() => {
  delete global.__workspaceSnapshot;
  jest.restoreAllMocks();
});

afterAll(() => {
  cleanupIsolatedSchoolStore();
});

describe('compact Academic dashboard endpoint', () => {
  test('returns only required Academic fields for School Authority', async () => {
    const res = await dispatch('/:schoolId/academic-dashboard', createRequest('school_authority'));
    const body = res.json.mock.calls[0][0];

    expect(res.status).not.toHaveBeenCalled();
    expect(body).toMatchObject({
      status: 'ok',
      school: {
        schoolId: SCHOOL_ID,
        name: 'Isolated Academic QA School',
        academicRecords: expect.arrayContaining([
          expect.objectContaining({ recordType: 'academic-years', name: '2026/2027', description: 'AY26', status: 'active' }),
          expect.objectContaining({ recordType: 'classes', name: 'Class A', status: 'active' }),
        ]),
      },
    });
    expect(body.school.academicRecords).toHaveLength(academicTypes.length + 1);
    expect(Object.keys(body.school)).toEqual([
      'schoolId', 'name', 'status', 'schoolStatus', 'subscriptionStatus', 'timezone', 'academicRecords',
    ]);
    expect(body.school.academicRecords.every((record) => (
      Object.keys(record).every((key) => ['recordType', 'name', 'description', 'status'].includes(key))
    ))).toBe(true);
    expect(JSON.stringify(body)).not.toContain('Restricted Student Name');
    expect(JSON.stringify(body)).not.toContain('restricted-student@example.invalid');
    expect(JSON.stringify(body)).not.toContain('restricted-teacher@example.invalid');
    expect(JSON.stringify(body)).not.toContain('Restricted administrative value');
  });

  test('limits Teacher class data to assigned classes and excludes rosters', async () => {
    const res = await dispatch('/:schoolId/academic-dashboard', createRequest('teacher'));
    const classes = res.json.mock.calls[0][0].school.academicRecords
      .filter((record) => record.recordType === 'classes');

    expect(classes).toEqual([{ recordType: 'classes', name: 'Class A', description: '', status: 'active' }]);
  });

  test('does not grant Students access to Academic data', async () => {
    const res = await dispatch('/:schoolId/academic-dashboard', createRequest('student'));

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }));
  });

  test.each(['school_authority', 'teacher'])('rejects cross-school %s requests before loading Academic data', async (role) => {
    const loadAcademicData = jest.spyOn(schoolService, 'getAcademicDashboardData');
    const res = await dispatch('/:schoolId/academic-dashboard', createRequest(role, OTHER_SCHOOL_ID));

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Tenant mismatch' }));
    expect(loadAcademicData).not.toHaveBeenCalled();
  });

  test.each([
    ['suspended', (school) => { school.schoolStatus = 'suspended'; }, 'SCHOOL_SUSPENDED'],
    ['inactive', (school) => { school.schoolStatus = 'inactive'; }, 'SCHOOL_SUSPENDED'],
    ['archived', (school) => { school.archivedAt = new Date().toISOString(); }, 'SCHOOL_ARCHIVED'],
    ['expired', (school) => { school.subscriptionStatus = 'expired'; }, 'SUBSCRIPTION_EXPIRED'],
  ])('rejects access to %s schools', async (_label, updateSchool, code) => {
    updateSchool(global.__workspaceSnapshot[0]);
    const res = await dispatch('/:schoolId/academic-dashboard', createRequest('school_authority'));

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code }));
  });

  test('rejects inactive accounts, missing authentication, and expired authentication', async () => {
    global.__workspaceSnapshot[0].users[0].status = 'inactive';
    const inactiveAccount = await dispatch('/:schoolId/academic-dashboard', createRequest('school_authority'));
    const missingAuthentication = await dispatch('/:schoolId/academic-dashboard', {
      params: { schoolId: SCHOOL_ID },
      headers: { host: 'localhost' },
    });
    const expiredAuthentication = await dispatch(
      '/:schoolId/academic-dashboard',
      createRequest('school_authority', SCHOOL_ID, { expired: true }),
    );

    expect(inactiveAccount.status).toHaveBeenCalledWith(403);
    expect(missingAuthentication.status).toHaveBeenCalledWith(401);
    expect(expiredAuthentication.status).toHaveBeenCalledWith(401);
  });

  test('reports failed Academic data loading without a success-shaped response', async () => {
    jest.spyOn(schoolService, 'getAcademicDashboardData').mockRejectedValue(new Error('database unavailable'));
    const res = await dispatch('/:schoolId/academic-dashboard', createRequest('school_authority'));

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      status: 'error',
      message: 'Unable to load academic data.',
    });
  });

  test('leaves the existing school-details response contract in place', async () => {
    jest.spyOn(schoolService, 'getDashboardSummary').mockResolvedValue({ schoolId: SCHOOL_ID, name: 'Isolated Academic QA School' });
    const res = await dispatch('/:schoolId', createRequest('school_authority'));

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      status: 'ok',
      school: expect.objectContaining({ schoolId: SCHOOL_ID, name: 'Isolated Academic QA School' }),
      summary: expect.objectContaining({ schoolId: SCHOOL_ID }),
    }));
  });

  test('preserves the Student school-details projection while denying the Academic endpoint', async () => {
    const res = await dispatch('/:schoolId', createRequest('student'));

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      status: 'ok',
      school: expect.objectContaining({
        student: expect.any(Object),
        students: expect.any(Array),
      }),
    }));
    expect(res.json.mock.calls[0][0].school.students).not.toContainEqual(
      expect.objectContaining({ studentId: 'unrelated-student' }),
    );
  });
});
