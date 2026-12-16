const crypto = require('crypto');

const mockState = {
  collections: new Map(),
  idTokens: new Map(),
  claims: new Map(),
};

function collectionRecords(name) {
  if (!mockState.collections.has(name)) mockState.collections.set(name, new Map());
  return mockState.collections.get(name);
}

function documentReference(collection, id) {
  const reference = { collection, id: String(id) };
  reference.get = async () => snapshot(reference, collectionRecords(collection).get(reference.id));
  reference.set = async (data, options = {}) => {
    const records = collectionRecords(collection);
    const current = records.get(reference.id);
    records.set(reference.id, options.merge === false ? structuredClone(data) : { ...(current || {}), ...structuredClone(data) });
  };
  return reference;
}

function snapshot(reference, record) {
  return {
    exists: record !== undefined,
    id: reference.id,
    data: () => (record === undefined ? undefined : structuredClone(record)),
  };
}

const mockFirestore = {
  collection(name) {
    return {
      doc(id) {
        return documentReference(name, id);
      },
      where(field, operator, value) {
        let limit = Infinity;
        const query = {
          limit(value) {
            limit = value;
            return query;
          },
          async get() {
            const docs = Array.from(collectionRecords(name).entries())
              .filter(([, record]) => operator === '==' && record[field] === value)
              .slice(0, limit)
              .map(([id, record]) => ({ id, data: () => structuredClone(record) }));
            return { docs, empty: docs.length === 0 };
          },
        };
        return query;
      },
    };
  },
  async runTransaction(callback) {
    const writes = [];
    const transaction = {
      get: async (reference) => snapshot(reference, collectionRecords(reference.collection).get(reference.id)),
      create: (reference, data) => writes.push({ type: 'create', reference, data }),
      set: (reference, data, options = {}) => writes.push({ type: 'set', reference, data, options }),
      update: (reference, data) => writes.push({ type: 'update', reference, data }),
    };
    const result = await callback(transaction);
    for (const write of writes) {
      const records = collectionRecords(write.reference.collection);
      const current = records.get(write.reference.id);
      if (write.type === 'create' && current !== undefined) throw new Error('Document already exists');
      records.set(
        write.reference.id,
        write.type === 'set' && write.options.merge === false
          ? structuredClone(write.data)
          : { ...(current || {}), ...structuredClone(write.data) },
      );
    }
    return result;
  },
};

const previousAccessSecret = process.env.JWT_ACCESS_SECRET;
const previousRefreshSecret = process.env.JWT_REFRESH_SECRET;
const previousRenderServiceId = process.env.RENDER_SERVICE_ID;
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(32).toString('hex');
process.env.JWT_REFRESH_SECRET = crypto.randomBytes(32).toString('hex');

jest.mock('../../../firebase.data', () => ({
  isFirebaseDataConfigured: () => true,
  getFirestore: () => mockFirestore,
}));
jest.mock('../../../firebase.admin', () => ({
  isFirebaseConfigured: () => true,
  verifyIdToken: jest.fn(async (token) => mockState.idTokens.get(token)),
  getUser: jest.fn(async (uid) => ({
    uid,
    email: Array.from(mockState.idTokens.values()).find((record) => record.uid === uid)?.email,
    emailVerified: true,
    disabled: false,
    customClaims: mockState.claims.get(uid) || {},
  })),
  setCustomUserClaims: jest.fn(async (uid, claims) => mockState.claims.set(uid, claims)),
}));
jest.mock('../../../config/prisma.client', () => null);
jest.mock('../../audit/audit.service', () => ({
  recordAuditEvent: jest.fn().mockResolvedValue(null),
}));
jest.mock('../../school/admissions.service', () => ({
  getAdmission: jest.fn(),
  findAdmissionsByPhotoPath: jest.fn().mockResolvedValue([]),
  updateAdmission: jest.fn(),
}));
jest.mock('../../../lib/supabaseClient', () => ({
  uploadSchoolFile: jest.fn(async () => ({ storage: 'r2', eTag: '"integration-test"' })),
  deleteSchoolFile: jest.fn(async () => true),
  createSchoolFileSignedUrl: jest.fn(async () => 'https://files.example.test/signed'),
  isR2Configured: jest.fn(() => true),
  getR2ConfigurationStatus: jest.fn(() => ({ configured: true, missingVariables: [], invalidVariables: [] })),
  getSchoolFilePublicUrl: jest.fn(() => null),
}));

const express = require('express');
const authRouter = require('../auth.controller');
const schoolRouter = require('../../school/school.controller');
const authMiddleware = require('../middleware/auth.middleware');
const fileRouter = require('../../../routes/files');
const storage = require('../../../lib/supabaseClient');

const SCHOOL_ID = 'release-school-a';
const OTHER_SCHOOL_ID = 'release-school-b';
const accounts = [
  { role: 'teacher', id: 'release-teacher', uid: 'release-uid-teacher', identifier: 'teacher-a@example.test' },
  { role: 'school_authority', id: 'release-authority', uid: 'release-uid-authority', identifier: 'authority-a@example.test' },
  { role: 'student', id: 'release-student', uid: 'release-uid-student', identifier: 'student-a@example.test' },
];
let server;

function seedFixture() {
  mockState.collections.clear();
  mockState.claims.clear();
  mockState.idTokens.clear();

  collectionRecords('tenants').set(SCHOOL_ID, {
    schoolId: SCHOOL_ID,
    status: 'active',
    schoolStatus: 'active',
    subscriptionStatus: 'active',
  });
  collectionRecords('tenants').set(OTHER_SCHOOL_ID, {
    schoolId: OTHER_SCHOOL_ID,
    status: 'active',
    schoolStatus: 'active',
    subscriptionStatus: 'active',
  });
  collectionRecords('classes').set(`${SCHOOL_ID}:class-a`, {
    schoolId: SCHOOL_ID,
    classId: 'class-a',
    name: 'Class A',
    teacherId: 'T-A',
    teacherIds: [],
  });
  collectionRecords('classes').set(`${SCHOOL_ID}:class-b`, {
    schoolId: SCHOOL_ID,
    classId: 'class-b',
    name: 'Class B',
    teacherId: 'T-B',
  });
  collectionRecords('teachers').set(`${SCHOOL_ID}:teacher-a`, {
    schoolId: SCHOOL_ID,
    teacherId: 'T-A',
    username: 'teacher-a@example.test',
    email: 'teacher-a@example.test',
    userId: 'release-teacher',
    firebaseUid: 'release-uid-teacher',
    assignedClasses: [],
    status: 'active',
    isVerified: true,
    emailVerified: true,
    invitationStatus: 'activated',
  });
  collectionRecords('teachers').set(`${SCHOOL_ID}:teacher-b`, {
    schoolId: SCHOOL_ID,
    teacherId: 'T-B',
    username: 'teacher-b@example.test',
    userId: 'other-teacher',
    assignedClasses: ['class-b'],
    status: 'active',
  });
  for (const [classId, count] of [['class-a', 8], ['class-b', 24]]) {
    for (let index = 1; index <= count; index += 1) {
      const studentId = `${classId.toUpperCase()}-${index}`;
      collectionRecords('students').set(`${SCHOOL_ID}:${studentId}`, {
        schoolId: SCHOOL_ID,
        studentId,
        fullName: studentId,
        classId,
        className: classId === 'class-a' ? 'Class A' : 'Class B',
        status: 'active',
      });
    }
  }

  for (const account of accounts) {
    const record = {
      id: account.id,
      email: account.identifier,
      username: account.identifier,
      teacherId: account.role === 'teacher' ? 'T-A' : undefined,
      studentId: account.role === 'student' ? 'STUDENT-A' : undefined,
      schoolId: SCHOOL_ID,
      tenantId: SCHOOL_ID,
      firebaseUid: account.uid,
      role: account.role,
      roles: [account.role],
      status: 'active',
      isVerified: true,
      platformAdmin: false,
      passwordNeedsReset: false,
      invitationStatus: account.role === 'teacher' ? 'activated' : undefined,
    };
    collectionRecords('users').set(account.id, record);
    mockState.idTokens.set(`firebase-${account.role}`, {
      uid: account.uid,
      email: account.identifier,
      email_verified: true,
    });
    mockState.claims.set(account.uid, {
      role: account.role,
      roles: [account.role],
      tenantId: SCHOOL_ID,
      schoolId: SCHOOL_ID,
      platformAdmin: false,
    });
  }
}

async function login(port, account, schoolId = SCHOOL_ID) {
  const response = await fetch(`http://127.0.0.1:${port}/api/v1/auth/firebase-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      idToken: `firebase-${account.role}`,
      schoolId,
      identifier: account.identifier,
      loginType: account.role,
    }),
  });
  return { response, body: await response.json() };
}

async function listStudents(port, token, schoolId = SCHOOL_ID, pageSize = 50) {
  return fetch(`http://127.0.0.1:${port}/api/v1/schools/${schoolId}/entities/students?pageSize=${pageSize}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

async function getSchoolDetails(port, token, schoolId = SCHOOL_ID) {
  return fetch(`http://127.0.0.1:${port}/api/v1/schools/${schoolId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/schools', schoolRouter);
  app.use('/api/v1/files', fileRouter);
  app.get('/api/v1/private', authMiddleware, (req, res) => res.json({ status: 'ok' }));
  server = await new Promise((resolve) => {
    const instance = app.listen(0, () => resolve(instance));
  });
});

beforeEach(() => seedFixture());

afterAll(async () => {
  if (server) await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  if (previousAccessSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
  else process.env.JWT_ACCESS_SECRET = previousAccessSecret;
  if (previousRefreshSecret === undefined) delete process.env.JWT_REFRESH_SECRET;
  else process.env.JWT_REFRESH_SECRET = previousRefreshSecret;
  if (previousRenderServiceId === undefined) delete process.env.RENDER_SERVICE_ID;
  else process.env.RENDER_SERVICE_ID = previousRenderServiceId;
});

test('Firebase school routes enforce roster role and tenant boundaries', async () => {
  const port = server.address().port;
  const teacherLogin = await login(port, accounts[0]);
  expect(teacherLogin.response.status).toBe(200);
  const teacherRoster = await listStudents(port, teacherLogin.body.accessToken);
  const teacherRosterBody = await teacherRoster.json();
  expect(teacherRoster.status).toBe(200);
  expect(teacherRosterBody.total).toBe(8);
  expect(teacherRosterBody.items.every((student) => student.classId === 'class-a')).toBe(true);

  const teacherDashboard = await getSchoolDetails(port, teacherLogin.body.accessToken);
  const teacherDashboardBody = await teacherDashboard.json();
  expect(teacherDashboard.status).toBe(200);
  expect(teacherDashboardBody.school.classes).toEqual([
    expect.objectContaining({ classId: 'class-a', teacherId: 'T-A', teacherIds: [] }),
  ]);
  expect(teacherDashboardBody.school.students).toHaveLength(8);
  expect(teacherDashboardBody.school.students.every((student) => student.classId === 'class-a')).toBe(true);

  const authorityLogin = await login(port, accounts[1]);
  expect(authorityLogin.response.status).toBe(200);
  const authorityDashboard = await getSchoolDetails(port, authorityLogin.body.accessToken);
  const authorityDashboardBody = await authorityDashboard.json();
  expect(authorityDashboard.status).toBe(200);
  expect(authorityDashboardBody.school.students).toHaveLength(32);

  const authorityRoster = await listStudents(port, authorityLogin.body.accessToken);
  const authorityRosterBody = await authorityRoster.json();
  expect(authorityRoster.status).toBe(200);
  expect(authorityRosterBody.total).toBe(32);

  const studentLogin = await login(port, accounts[2]);
  expect(studentLogin.response.status).toBe(200);
  const studentRoster = await listStudents(port, studentLogin.body.accessToken);
  expect(studentRoster.status).toBe(403);

  const crossTenantRoster = await listStudents(port, teacherLogin.body.accessToken, OTHER_SCHOOL_ID);
  expect(crossTenantRoster.status).toBe(403);

  const unauthenticatedRoster = await listStudents(port, null);
  expect(unauthenticatedRoster.status).toBe(401);
});

test('a School Authority class assignment appears on the teacher dashboard immediately', async () => {
  const port = server.address().port;
  const classA = collectionRecords('classes').get(`${SCHOOL_ID}:class-a`);
  collectionRecords('classes').set(`${SCHOOL_ID}:class-a`, {
    ...classA,
    teacherId: null,
    teacherIds: [],
  });

  const teacherLogin = await login(port, accounts[0]);
  expect(teacherLogin.response.status).toBe(200);
  const beforeAssignment = await getSchoolDetails(port, teacherLogin.body.accessToken);
  const beforeAssignmentBody = await beforeAssignment.json();
  expect(beforeAssignment.status).toBe(200);
  expect(beforeAssignmentBody.school.classes).toHaveLength(0);
  expect(beforeAssignmentBody.school.students).toHaveLength(0);

  const authorityLogin = await login(port, accounts[1]);
  expect(authorityLogin.response.status).toBe(200);
  const assignment = await fetch(`http://127.0.0.1:${port}/api/v1/schools/${SCHOOL_ID}/entities/classes/class-a`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${authorityLogin.body.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ teacherIds: ['T-A'] }),
  });
  const assignmentBody = await assignment.json();
  expect(assignment.status).toBe(200);
  expect(assignmentBody.entity.teacherIds).toEqual(['T-A']);

  const afterAssignment = await getSchoolDetails(port, teacherLogin.body.accessToken);
  const afterAssignmentBody = await afterAssignment.json();
  expect(afterAssignment.status).toBe(200);
  expect(afterAssignmentBody.school.classes).toEqual([
    expect.objectContaining({ classId: 'class-a', teacherIds: ['T-A'] }),
  ]);
  expect(afterAssignmentBody.school.students).toHaveLength(8);
  expect(afterAssignmentBody.school.students.every((student) => student.classId === 'class-a')).toBe(true);
});

test('Firebase-authenticated student photo upload checks ownership and persists the profile reference', async () => {
  const studentEmail = accounts[2].identifier;
  const studentUser = collectionRecords('users').get(accounts[2].id);
  collectionRecords('users').delete(accounts[2].id);
  collectionRecords('users').set(`${SCHOOL_ID}:${studentEmail}`, studentUser);
  const studentRecord = collectionRecords('students').get(`${SCHOOL_ID}:CLASS-A-1`);
  collectionRecords('students').set(`${SCHOOL_ID}:CLASS-A-1`, {
    ...studentRecord,
    email: studentEmail,
    username: studentEmail,
  });

  const studentLogin = await login(server.address().port, accounts[2]);
  expect(studentLogin.response.status).toBe(200);
  storage.uploadSchoolFile.mockClear();

  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const upload = (studentId, filename) => fetch(
      `http://127.0.0.1:${server.address().port}/api/v1/files/upload?filename=student-profile/${filename}&ownerType=student&ownerId=${studentId}&ownerField=profilePhotoPath`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentLogin.body.accessToken}`,
          'Content-Type': 'image/png',
        },
        body: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      },
    );

    const authorizedUpload = await upload('CLASS-A-1', 'student-photo.png');
    expect(authorizedUpload.status).toBe(201);
    expect(await authorizedUpload.json()).toEqual(expect.objectContaining({
      status: 'ok',
      path: 'student-profile/student-photo.png',
    }));
    expect(storage.uploadSchoolFile).toHaveBeenCalledWith(
      `${SCHOOL_ID}/student-profile/student-photo.png`,
      expect.any(Buffer),
      expect.objectContaining({ upsert: false }),
    );
    expect(collectionRecords('students').get(`${SCHOOL_ID}:CLASS-A-1`).profilePhotoPath)
      .toBe('student-profile/student-photo.png');

    const unauthorizedUpload = await upload('CLASS-B-1', 'other-student-photo.png');
    expect(unauthorizedUpload.status).toBe(403);
    expect(await unauthorizedUpload.json()).toEqual(expect.objectContaining({
      status: 'error',
      message: 'You are not authorized to upload a file for this record.',
    }));
    expect(storage.uploadSchoolFile).toHaveBeenCalledTimes(1);
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});

test('Firebase teacher can create a student and upload its photo using the returned student ID', async () => {
  const port = server.address().port;
  const teacherLogin = await login(port, accounts[0]);
  expect(teacherLogin.response.status).toBe(200);
  storage.uploadSchoolFile.mockClear();

  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const createResponse = await fetch(`http://127.0.0.1:${port}/api/v1/schools/${SCHOOL_ID}/entities/students`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${teacherLogin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fullName: 'New Teacher Student',
        email: 'new-teacher-student@example.test',
        classId: 'class-a',
        className: 'Class A',
      }),
    });
    const createBody = await createResponse.json();
    expect(createResponse.status).toBe(201);
    expect(createBody.entity.studentId).toBeTruthy();

    const uploadResponse = await fetch(
      `http://127.0.0.1:${port}/api/v1/files/upload?filename=student-profile/new-teacher-student.png&ownerType=student&ownerId=${encodeURIComponent(createBody.entity.studentId)}&ownerField=profilePhotoPath`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${teacherLogin.body.accessToken}`,
          'Content-Type': 'image/png',
        },
        body: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      },
    );
    expect(uploadResponse.status).toBe(201);
    expect(await uploadResponse.json()).toEqual(expect.objectContaining({
      status: 'ok',
      path: 'student-profile/new-teacher-student.png',
    }));
    expect(storage.uploadSchoolFile).toHaveBeenCalledWith(
      `${SCHOOL_ID}/student-profile/new-teacher-student.png`,
      expect.any(Buffer),
      expect.objectContaining({ upsert: false }),
    );
    expect(collectionRecords('students').get(`${SCHOOL_ID}:${createBody.entity.studentId}`).profilePhotoPath)
      .toBe('student-profile/new-teacher-student.png');
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});

test('teacher login with another valid School ID returns a generic authentication error', async () => {
  const { response, body } = await login(server.address().port, accounts[0], OTHER_SCHOOL_ID);

  expect(response.status).toBe(401);
  expect(body).toEqual({ status: 'error', message: 'Unable to sign in. Please check your details.' });
});

test('a Google UID linked to one school cannot be reused for a matching email in another school', async () => {
  const duplicateUserId = 'release-duplicate-authority';
  collectionRecords('users').set(duplicateUserId, {
    id: duplicateUserId,
    email: accounts[1].identifier,
    username: accounts[1].identifier,
    schoolId: OTHER_SCHOOL_ID,
    tenantId: OTHER_SCHOOL_ID,
    role: 'school_authority',
    roles: ['school_authority'],
    status: 'active',
    isVerified: true,
    platformAdmin: false,
  });

  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/auth/firebase-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      idToken: 'firebase-school_authority',
      schoolId: OTHER_SCHOOL_ID,
      identifier: accounts[1].identifier,
      loginType: 'school_authority',
    }),
  });

  expect(response.status).toBe(401);
  expect(collectionRecords('users').get(duplicateUserId).firebaseUid).toBeUndefined();
  expect(mockState.claims.get(accounts[1].uid)).toMatchObject({
    role: 'school_authority',
    tenantId: SCHOOL_ID,
    schoolId: SCHOOL_ID,
  });
});

test('Firebase logout revokes the old Firestore-backed access session and a new login works', async () => {
  const port = server.address().port;
  const firstLogin = await login(port, accounts[0]);
  expect(firstLogin.response.status).toBe(200);
  const firstToken = firstLogin.body.accessToken;
  const firstCookie = firstLogin.response.headers.get('set-cookie')?.split(';')[0];
  expect(firstCookie).toMatch(/^globyedu_refresh_token=/);

  const beforeLogout = await fetch(`http://127.0.0.1:${port}/api/v1/private`, {
    headers: { Authorization: `Bearer ${firstToken}` },
  });
  expect(beforeLogout.status).toBe(200);
  const oldSessionId = collectionRecords('users').get(accounts[0].id).activeSessionIds[0];
  expect(collectionRecords('authSessions').get(oldSessionId).revoked).toBe(false);

  const logout = await fetch(`http://127.0.0.1:${port}/api/v1/auth/logout`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer invalid-or-expired-access-token',
      Cookie: firstCookie,
    },
  });
  expect(logout.status).toBe(200);
  expect(collectionRecords('authSessions').get(oldSessionId).revoked).toBe(true);

  const afterLogout = await fetch(`http://127.0.0.1:${port}/api/v1/private`, {
    headers: { Authorization: `Bearer ${firstToken}` },
  });
  expect(afterLogout.status).toBe(401);

  const secondLogin = await login(port, accounts[0]);
  expect(secondLogin.response.status).toBe(200);
  expect(secondLogin.body.accessToken).not.toBe(firstToken);
  const afterFreshLogin = await fetch(`http://127.0.0.1:${port}/api/v1/private`, {
    headers: { Authorization: `Bearer ${secondLogin.body.accessToken}` },
  });
  expect(afterFreshLogin.status).toBe(200);
});

test('Firebase refresh cookie is secure on Render even without production NODE_ENV', async () => {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousRenderServiceIdForTest = process.env.RENDER_SERVICE_ID;
  process.env.NODE_ENV = 'test';
  process.env.RENDER_SERVICE_ID = 'render-auth-test';

  try {
    const result = await login(server.address().port, accounts[0]);
    expect(result.response.status).toBe(200);
    expect(result.response.headers.get('set-cookie')).toMatch(/; Secure; SameSite=Strict/i);
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousRenderServiceIdForTest === undefined) delete process.env.RENDER_SERVICE_ID;
    else process.env.RENDER_SERVICE_ID = previousRenderServiceIdForTest;
  }
});
