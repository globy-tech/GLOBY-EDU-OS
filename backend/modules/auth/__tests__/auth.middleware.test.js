const crypto = require('crypto');
const path = require('path');

jest.mock('../../../config/prisma.client', () => ({
  user: {
    findUnique: jest.fn().mockResolvedValue(null),
  },
}));

jest.mock('../../../firebase.admin', () => ({
  isFirebaseConfigured: jest.fn(() => false),
  verifyIdToken: jest.fn(),
  getUser: jest.fn(),
}));

jest.mock('../../../firebase.data', () => ({
  isFirebaseDataConfigured: jest.fn(() => false),
  getFirestore: jest.fn(),
}));

const authMiddleware = require('../middleware/auth.middleware');
const { signAccessToken } = require('../utils/token');
const { EXTERNAL_SERVICE_VARIABLES } = require('../../../config/qa-config');

describe('authMiddleware', () => {
  test.each([
    ['school_authority', false, 200, 'qa-school'],
    ['super_admin', true, 403, 'qa-school'],
    ['platform-admin', false, 403, 'qa-school'],
    ['school_authority', false, 401, 'other-school'],
  ])('applies QA mock authentication policy for %s identities with platform flag %s in %s', async (role, platformAdmin, expectedStatus, tokenSchoolId) => {
    const keys = [
      ...EXTERNAL_SERVICE_VARIABLES,
      'NODE_ENV',
      'GLOBY_QA_MODE',
      'DATA_STORE_MODE',
      'GLOBY_QA_HOME',
      'GLOBY_SCHOOLS_FILE',
      'GLOBY_AUDIT_FILE',
      'GLOBY_PASSWORD_RESET_TOKENS_FILE',
      'DATABASE_URL',
      'USE_REAL_DATABASE',
      'RENDER_SERVICE_ID',
      'HOST',
      'PORT',
      'APP_URL',
      'JWT_ACCESS_SECRET',
      'JWT_REFRESH_SECRET',
    ];
    const original = new Map(keys.map((key) => [key, process.env[key]]));
    const originalSnapshot = global.__workspaceSnapshot;
    EXTERNAL_SERVICE_VARIABLES.forEach((key) => { delete process.env[key]; });
    process.env.NODE_ENV = 'development';
    process.env.GLOBY_QA_MODE = 'true';
    process.env.DATA_STORE_MODE = 'json';
    process.env.GLOBY_QA_HOME = path.dirname(process.env.GLOBY_SCHOOLS_FILE);
    process.env.GLOBY_AUDIT_FILE = path.join(process.env.GLOBY_QA_HOME, 'audit-logs.json');
    process.env.GLOBY_PASSWORD_RESET_TOKENS_FILE = path.join(process.env.GLOBY_QA_HOME, 'password-reset-tokens.json');
    process.env.DATABASE_URL = '';
    process.env.USE_REAL_DATABASE = '';
    delete process.env.RENDER_SERVICE_ID;
    process.env.HOST = '127.0.0.1';
    process.env.PORT = '4001';
    process.env.APP_URL = 'http://127.0.0.1:4001';
    process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('base64');
    process.env.JWT_REFRESH_SECRET = crypto.randomBytes(48).toString('base64');
    global.__workspaceSnapshot = [{
      schoolId: 'qa-school',
      users: [{
        username: 'qa-user',
        email: 'qa-user@example.test',
        role,
        status: 'active',
        platformAdmin,
      }],
    }];

    try {
      const token = `mock-jwt-${Buffer.from(`${tokenSchoolId}:qa-user`).toString('base64')}`;
      const req = {
        headers: { authorization: `Bearer ${token}` },
        path: '/api/v1/schools/qa-school',
      };
      const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
      };
      const next = jest.fn();

      await authMiddleware(req, res, next);

      if (expectedStatus === 200) {
        expect(next).toHaveBeenCalledTimes(1);
        expect(req.user).toMatchObject({
          userId: 'qa-school:qa-user',
          tenantId: 'qa-school',
          roles: ['school_authority'],
          platformAdmin: false,
        });
        expect(res.status).not.toHaveBeenCalled();
      } else {
        expect(res.status).toHaveBeenCalledWith(expectedStatus);
        expect(next).not.toHaveBeenCalled();
      }
    } finally {
      if (originalSnapshot === undefined) delete global.__workspaceSnapshot;
      else global.__workspaceSnapshot = originalSnapshot;
      for (const key of keys) {
        const value = original.get(key);
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  test('rejects mock tokens outside isolated QA mode', async () => {
    const originalQaMode = process.env.GLOBY_QA_MODE;
    const originalRender = process.env.RENDER_SERVICE_ID;
    const originalNodeEnv = process.env.NODE_ENV;
    delete process.env.GLOBY_QA_MODE;
    delete process.env.RENDER_SERVICE_ID;
    process.env.NODE_ENV = 'development';

    try {
      const token = `mock-jwt-${Buffer.from('globy-school:authority@globyedu.test').toString('base64')}`;
      const req = {
        headers: { authorization: `Bearer ${token}` },
        path: '/api/v1/schools/globy-school',
      };
      const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
      };
      const next = jest.fn();

      await authMiddleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    } finally {
      if (originalQaMode === undefined) delete process.env.GLOBY_QA_MODE;
      else process.env.GLOBY_QA_MODE = originalQaMode;
      if (originalRender === undefined) delete process.env.RENDER_SERVICE_ID;
      else process.env.RENDER_SERVICE_ID = originalRender;
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
    }
  });

  test.each([
    ['school-scoped', 'qa-school'],
    ['tenantless platform-shaped', null],
  ])('rejects signed fallback %s tokens on externally bound development servers', async (label, tenantId) => {
    const originalNodeEnv = process.env.NODE_ENV;
    const originalHost = process.env.HOST;
    const originalQaMode = process.env.GLOBY_QA_MODE;
    process.env.NODE_ENV = 'development';
    process.env.HOST = '0.0.0.0';
    delete process.env.GLOBY_QA_MODE;

    try {
      const token = signAccessToken({
        userId: 'qa-school:qa-user',
        tenantId,
        roles: [tenantId ? 'school_authority' : 'super_admin'],
        platformAdmin: tenantId === null,
      });
      const req = {
        headers: { authorization: `Bearer ${token}` },
        path: '/api/v1/schools/qa-school',
      };
      const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
      };
      const next = jest.fn();

      await authMiddleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    } finally {
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
      if (originalHost === undefined) delete process.env.HOST;
      else process.env.HOST = originalHost;
      if (originalQaMode === undefined) delete process.env.GLOBY_QA_MODE;
      else process.env.GLOBY_QA_MODE = originalQaMode;
    }
  });

  test('rejects mock tokens in production', async () => {
    const originalNodeEnv = process.env.NODE_ENV;
    const originalQaMode = process.env.GLOBY_QA_MODE;
    process.env.NODE_ENV = 'production';
    process.env.GLOBY_QA_MODE = 'true';

    try {
      const token = `mock-jwt-${Buffer.from('globy-school:authority@globyedu.test').toString('base64')}`;
      const req = {
        headers: { authorization: `Bearer ${token}` },
        path: '/api/v1/schools/globy-school',
      };
      const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
      };
      const next = jest.fn();

      await authMiddleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    } finally {
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
      if (originalQaMode === undefined) delete process.env.GLOBY_QA_MODE;
      else process.env.GLOBY_QA_MODE = originalQaMode;
    }
  });

  test('accepts fallback development users for local school tokens even when no Prisma row exists', async () => {
    const token = signAccessToken({
      userId: 'globy-school:ataetaben@gmail.com',
      tenantId: 'globy-school',
      roles: ['super_admin'],
      platformAdmin: true,
      passwordNeedsReset: false,
    });

    const req = {
      headers: { authorization: `Bearer ${token}` },
      path: '/api/v1/schools/summary',
    };
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    const next = jest.fn();

    await authMiddleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user).toMatchObject({
      userId: 'globy-school:ataetaben@gmail.com',
      tenantId: 'globy-school',
      roles: ['super_admin'],
      platformAdmin: true,
    });
    expect(res.status).not.toHaveBeenCalled();
  });

  test('accepts a valid Firestore school account when Firebase claims are absent or stale', async () => {
    const firebaseAdmin = require('../../../firebase.admin');
    const firebaseData = require('../../../firebase.data');
    jest.spyOn(firebaseData, 'isFirebaseDataConfigured').mockReturnValue(true);
    jest.spyOn(firebaseData, 'getFirestore').mockReturnValue({
      collection: (name) => {
        if (name === 'users') {
          return {
            doc: (id) => ({
              get: async () => ({
                exists: true,
                data: () => ({
                  id,
                  email: 'authority@globyedu.test',
                  schoolId: 'globy-school',
                  tenantId: 'globy-school',
                  roles: ['school_authority'],
                  status: 'active',
                  firebaseUid: 'firebase-user-1',
                  platformAdmin: false,
                  passwordNeedsReset: false,
                }),
              }),
            }),
            where: () => ({ get: async () => ({ empty: false, docs: [{ id: 'user-1', data: () => ({
              id: 'user-1',
              email: 'authority@globyedu.test',
              schoolId: 'globy-school',
              tenantId: 'globy-school',
              roles: ['school_authority'],
              status: 'active',
              firebaseUid: 'firebase-user-1',
              platformAdmin: false,
              passwordNeedsReset: false,
            }) }] }) }),
          };
        }
        return {
          doc: (id) => ({
            get: async () => ({
              exists: true,
              data: () => ({ userId: 'user-1', revoked: false, expiresAt: Date.now() + 3600000 }),
            }),
          }),
        };
      },
    });
    firebaseAdmin.getUser.mockResolvedValue({ disabled: false, customClaims: {} });

    const token = signAccessToken({
      userId: 'user-1',
      tenantId: 'globy-school',
      roles: ['school_authority'],
      platformAdmin: false,
      passwordNeedsReset: false,
      sessionId: 'session-1',
    });
    const req = {
      headers: { authorization: `Bearer ${token}` },
      path: '/api/v1/schools/globy-school/summary',
    };
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    const next = jest.fn();

    await authMiddleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user).toMatchObject({
      userId: 'user-1',
      tenantId: 'globy-school',
      roles: ['school_authority'],
    });
    expect(res.status).not.toHaveBeenCalled();
  });
});
