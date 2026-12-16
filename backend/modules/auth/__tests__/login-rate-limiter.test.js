const mockState = {
  firebaseConfigured: false,
  records: new Map(),
  firestoreUnavailable: false,
};

jest.mock('../../../firebase.data', () => ({
  isFirebaseDataConfigured: jest.fn(() => mockState.firebaseConfigured),
  getFirestore: jest.fn(() => {
    if (mockState.firestoreUnavailable) throw new Error('synthetic firestore unavailable');
    return ({
    collection: (name) => ({
      doc: (id) => ({
        id,
        get: async () => ({
          exists: mockState.records.has(id),
          data: () => mockState.records.get(id),
        }),
        delete: async () => {
          mockState.records.delete(id);
        },
      }),
    }),
    runTransaction: jest.fn(async (callback) => {
      await callback({
        get: async (reference) => ({
          exists: mockState.records.has(reference.id),
          data: () => mockState.records.get(reference.id),
        }),
        set: (reference, data) => {
          mockState.records.set(reference.id, data);
        },
      });
    }),
    });
  }),
}));

describe('login rate limiter storage', () => {
  beforeEach(() => {
    jest.resetModules();
    mockState.firebaseConfigured = false;
    mockState.records.clear();
    mockState.firestoreUnavailable = false;
  });

  test('uses process-local state outside Firebase data mode', async () => {
    const limiter = require('../utils/login-rate-limiter');
    const key = 'local:test-user';

    for (let attempt = 0; attempt < 8; attempt += 1) {
      await limiter.recordLoginFailure(key);
    }

    await expect(limiter.isLoginRateLimited(key)).resolves.toBe(true);
  });

  test('uses a shared Firestore counter in Firebase data mode', async () => {
    mockState.firebaseConfigured = true;
    const limiter = require('../utils/login-rate-limiter');
    const key = 'firebase:test-user';

    for (let attempt = 0; attempt < 8; attempt += 1) {
      await limiter.recordLoginFailure(key);
    }

    await expect(limiter.isLoginRateLimited(key)).resolves.toBe(true);
  });

  test('clears a shared Firestore failure counter', async () => {
    mockState.firebaseConfigured = true;
    const limiter = require('../utils/login-rate-limiter');
    const key = 'firebase:successful-user';

    await limiter.recordLoginFailure(key);
    await limiter.clearLoginFailures(key);

    await expect(limiter.isLoginRateLimited(key)).resolves.toBe(false);
  });

  test('falls back to process-local counters when Firestore is unavailable', async () => {
    mockState.firebaseConfigured = true;
    mockState.firestoreUnavailable = true;
    const limiter = require('../utils/login-rate-limiter');
    const key = 'firebase:outage-user';

    for (let attempt = 0; attempt < 8; attempt += 1) {
      await limiter.recordLoginFailure(key);
    }

    await expect(limiter.isLoginRateLimited(key)).resolves.toBe(true);
  });
});
