const fs = require('fs');
const path = require('path');
const vm = require('vm');

const sourcePath = path.join(__dirname, '..', 'firebase-client.js');
const requiredFields = ['apiKey', 'authDomain', 'projectId', 'appId'];
const completeConfig = {
  apiKey: 'test-public-api-key',
  authDomain: 'test-public-project.firebaseapp.com',
  projectId: 'test-public-project',
  appId: 'test-public-app-id',
};

function loadFirebaseClient(config, firebaseModules = {}) {
  const context = {
    __GLOBYEDU_FIREBASE_CONFIG__: config,
    __firebaseAppModule: Promise.resolve(firebaseModules.app || {}),
    __firebaseAuthModule: Promise.resolve(firebaseModules.auth || {}),
  };
  let source = fs.readFileSync(sourcePath, 'utf8');
  source = source
    .replace("await import('https://www.gstatic.com/firebasejs/12.16.0/firebase-app.js')", 'await globalThis.__firebaseAppModule')
    .replace("await import('https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js')", 'await globalThis.__firebaseAuthModule');
  const exportBlock = source.match(/export\s*\{([\s\S]*?)\};\s*$/);
  if (!exportBlock) throw new Error('Firebase client exports could not be loaded for testing.');

  const exportedNames = exportBlock[1].split(',').map((name) => name.trim()).filter(Boolean);
  const testExports = `globalThis.__firebaseClientExports = { ${exportedNames
    .map((name) => `${name}: ${name}`)
    .join(', ')} };`;
  vm.runInNewContext(source.replace(exportBlock[0], testExports), context);
  return context.__firebaseClientExports;
}

describe('Firebase client configuration', () => {
  test.each(requiredFields)('requires %s before enabling Firebase', (field) => {
    const config = { ...completeConfig };
    delete config[field];

    expect(loadFirebaseClient(config).isFirebaseConfigured()).toBe(false);
  });

  test('accepts complete required fields when optional web fields are absent', () => {
    expect(loadFirebaseClient(completeConfig).isFirebaseConfigured()).toBe(true);
  });

  test('initializes the Firebase app and Auth with the supplied public configuration', async () => {
    const app = { name: 'test-app' };
    const auth = { currentUser: null };
    const credential = { user: { uid: 'test-user' } };
    const initializeApp = jest.fn(() => app);
    const getAuth = jest.fn(() => auth);
    const signInWithEmailAndPassword = jest.fn(async () => credential);
    const client = loadFirebaseClient(completeConfig, {
      app: { initializeApp },
      auth: { getAuth, signInWithEmailAndPassword },
    });

    await expect(client.firebaseSignInWithEmail('user@example.test', 'test-password')).resolves.toBe(credential);
    expect(initializeApp).toHaveBeenCalledWith(completeConfig);
    expect(getAuth).toHaveBeenCalledWith(app);
    expect(signInWithEmailAndPassword).toHaveBeenCalledWith(auth, 'user@example.test', 'test-password');
  });

  test('rejects Firebase auth calls before loading SDK modules when configuration is incomplete', async () => {
    const client = loadFirebaseClient({ apiKey: completeConfig.apiKey });

    await expect(client.firebaseSignInWithEmail('user@example.test', 'password'))
      .rejects.toThrow('Firebase configuration is not set. Configure the FIREBASE_* web variables on the backend.');
  });
});
