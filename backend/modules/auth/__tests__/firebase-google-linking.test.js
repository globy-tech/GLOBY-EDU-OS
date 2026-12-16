jest.mock('../../../firebase.admin', () => ({
  isFirebaseConfigured: jest.fn(() => true),
  verifyIdToken: jest.fn(async () => ({
    uid: 'google-uid-1',
    email: 'teacher@globy.test',
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
  })),
  getUser: jest.fn(async () => ({
    uid: 'google-uid-1',
    email: 'teacher@globy.test',
    emailVerified: true,
    disabled: false,
    providerData: [{ providerId: 'google.com' }],
  })),
}));

jest.mock('../../../firebase.data', () => ({
  isFirebaseDataConfigured: jest.fn(() => true),
  getFirestore: () => ({
    collection: () => ({
      doc: (id) => ({ id, path: `mock/${id}` }),
      where: () => ({ get: async () => ({ docs: [] }) }),
    }),
    runTransaction: async (callback) => callback({
      get: async () => ({ exists: true, data: () => ({ status: 'active', activeSessionIds: [] }) }),
      create: jest.fn(),
      update: jest.fn(),
    }),
  }),
}));

jest.mock('../../../firebase.core', () => ({
  getTenant: jest.fn(async () => ({ id: 'globy-school', schoolId: 'globy-school', schoolStatus: 'active' })),
  listBySchool: jest.fn(async () => [
    {
      id: 'teacher-1',
      schoolId: 'globy-school',
      email: 'teacher@globy.test',
      teacherId: 'T001',
      role: 'teacher',
      status: 'active',
      firebaseUid: 'google-uid-1',
      passwordNeedsReset: false,
      emailVerified: true,
      invitationStatus: 'activated',
    },
  ]),
  saveById: jest.fn(async (collection, id, data) => ({
    id,
    schoolId: 'globy-school',
    email: 'teacher@globy.test',
    teacherId: 'T001',
    role: 'teacher',
    status: 'active',
    ...data,
  })),
  getById: jest.fn(async () => ({
    id: 'teacher-1',
    schoolId: 'globy-school',
    email: 'teacher@globy.test',
    teacherId: 'T001',
    firebaseUid: 'google-uid-1',
    role: 'teacher',
    status: 'active',
    passwordNeedsReset: false,
    emailVerified: true,
    invitationStatus: 'activated',
  })),
}));

jest.mock('../../../config/prisma.client', () => ({ __stub: true }));

const authService = require('../auth.service');
const firebaseAdmin = require('../../../firebase.admin');
const firebaseCore = require('../../../firebase.core');

describe('Firebase Google account linking', () => {
  beforeEach(() => {
    firebaseCore.listBySchool.mockImplementation(async () => [{
      id: 'teacher-1',
      schoolId: 'globy-school',
      email: 'teacher@globy.test',
      teacherId: 'T001',
      role: 'teacher',
      status: 'active',
      firebaseUid: 'google-uid-1',
      passwordNeedsReset: false,
      emailVerified: true,
      invitationStatus: 'activated',
    }]);
  });

  test('links an existing teacher by tenant, identifier, role, and verified Google email', async () => {
    const result = await authService.loginWithFirebaseIdToken('google-token', 'globy-school', {
      identifier: 'T001',
      loginType: 'teacher',
    });

    expect(result.schoolId).toBe('globy-school');
    expect(result.user.id).toBe('teacher-1');
    expect(firebaseCore.saveById).toHaveBeenCalledWith('users', 'teacher-1', expect.objectContaining({
      firebaseUid: 'google-uid-1',
      emailVerified: true,
      invitationStatus: 'activated',
    }), true);
  });

  test('rejects Student Google sign-in while preserving the Student login methods', async () => {
    await expect(authService.loginWithFirebaseIdToken('google-token', 'globy-school', {
      identifier: 'T001',
      loginType: 'student',
    })).rejects.toThrow(/Google sign-in is unavailable for Student accounts/i);
  });

  test('rejects linking a Google identity already owned by another user', async () => {
    firebaseCore.listBySchool.mockImplementation(async (collection) => (
      collection === 'teachers'
        ? [{ id: 'teacher-1', schoolId: 'globy-school', status: 'active', teacherId: 'T001', email: 'teacher@globy.test', firebaseUid: 'google-uid-1' }]
        : [
          { id: 'teacher-1', schoolId: 'globy-school', status: 'active' },
          { id: 'student-1', schoolId: 'globy-school', firebaseUid: 'google-uid-1', status: 'active' },
        ]
    ));

    await expect(authService.linkFirebaseIdentity('google-token', 'teacher-1', 'globy-school'))
      .rejects.toThrow(/already linked/i);
  });

  test('links Google to the existing, activated teacher Firebase UID', async () => {
    const result = await authService.linkFirebaseIdentity('google-token', 'teacher-1', 'globy-school');

    expect(result.id).toBe('teacher-1');
    expect(firebaseCore.saveById).toHaveBeenCalledWith('users', 'teacher-1', expect.objectContaining({
      firebaseUid: 'google-uid-1',
      googleEmail: 'teacher@globy.test',
      authProvider: 'google.com',
    }));
  });

  test('rejects Student identity linking', async () => {
    firebaseCore.getById.mockResolvedValueOnce({
      id: 'student-1',
      schoolId: 'globy-school',
      tenantId: 'globy-school',
      email: 'teacher@globy.test',
      role: 'student',
      roles: ['student'],
      status: 'active',
      firebaseUid: 'google-uid-1',
    });

    await expect(authService.linkFirebaseIdentity('google-token', 'student-1', 'globy-school'))
      .rejects.toThrow(/Student Google sign-in is unavailable/i);
  });

  test('does not link a verified Google identity whose email differs from the signed-in GlobyEdu account', async () => {
    firebaseAdmin.verifyIdToken.mockResolvedValueOnce({
      uid: 'other-google-uid',
      email: 'different@globy.test',
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' },
    });
    const saveById = jest.spyOn(firebaseCore, 'saveById');
    saveById.mockClear();

    await expect(authService.linkFirebaseIdentity('google-token', 'teacher-1', 'globy-school'))
      .rejects.toThrow(/verified Google identity matching the active user account/i);
    expect(saveById).not.toHaveBeenCalled();
  });

  test('rejects an unverified Google email during identity linking', async () => {
    firebaseAdmin.verifyIdToken.mockResolvedValueOnce({
      uid: 'google-uid-1',
      email: 'teacher@globy.test',
      email_verified: false,
      firebase: { sign_in_provider: 'google.com' },
    });

    await expect(authService.linkFirebaseIdentity('google-token', 'teacher-1', 'globy-school'))
      .rejects.toThrow(/verified Google identity/i);
  });

  test('requires a pre-provisioned active teacher roster record before linking Google', async () => {
    firebaseCore.listBySchool.mockResolvedValueOnce([]);

    await expect(authService.linkFirebaseIdentity('google-token', 'teacher-1', 'globy-school'))
      .rejects.toThrow(/active, provisioned teacher account/i);
  });

  test('requires Firebase Auth to confirm the Google provider is linked', async () => {
    firebaseAdmin.getUser.mockResolvedValueOnce({
      uid: 'google-uid-1',
      email: 'teacher@globy.test',
      emailVerified: true,
      disabled: false,
      providerData: [{ providerId: 'password' }],
    });

    await expect(authService.linkFirebaseIdentity('google-token', 'teacher-1', 'globy-school'))
      .rejects.toThrow(/verified Google identity matching the active user account/i);
  });
});
