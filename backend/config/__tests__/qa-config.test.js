const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const {
  assertIsolatedQaConfiguration,
  assertTestDataFilePath,
  isMockAuthAllowed,
  isDevelopmentFallbackAuthAllowed,
} = require('../qa-config');

function createTempDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), `globy-qa-config-${process.pid}-`));
}

function createQaEnv(qaHome) {
  return {
    GLOBY_QA_MODE: 'true',
    NODE_ENV: 'development',
    HOST: '127.0.0.1',
    PORT: '4001',
    APP_URL: 'http://127.0.0.1:4001',
    DATA_STORE_MODE: 'json',
    GLOBY_QA_HOME: qaHome,
    GLOBY_SCHOOLS_FILE: path.join(qaHome, 'schools.json'),
    GLOBY_AUDIT_FILE: path.join(qaHome, 'audit-logs.json'),
    GLOBY_PASSWORD_RESET_TOKENS_FILE: path.join(qaHome, 'password-reset-tokens.json'),
    JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('base64'),
    JWT_REFRESH_SECRET: crypto.randomBytes(48).toString('base64'),
  };
}

describe('isolated QA configuration', () => {
  const qaHome = path.join(os.tmpdir(), `globy-qa-config-${process.pid}`);

  test.each(['GLOBY_SCHOOLS_FILE', 'GLOBY_AUDIT_FILE'])(
    'requires %s to be explicitly configured outside the repository in test mode',
    (variable) => {
      const repositoryFile = path.resolve(__dirname, '..', '..', 'data', 'synthetic-test-store.json');
      const externalFile = path.join(os.tmpdir(), `globy-test-store-${variable}-${process.pid}.json`);
      expect(() => assertTestDataFilePath({ NODE_ENV: 'test' }, variable)).toThrow(/required in test mode/);
      expect(() => assertTestDataFilePath({
        NODE_ENV: 'test',
        [variable]: repositoryFile,
      }, variable)).toThrow(/outside the repository in test mode/);
      expect(() => assertTestDataFilePath({
        NODE_ENV: 'test',
        [variable]: externalFile,
      }, variable)).not.toThrow();
    },
  );

  test('accepts explicit JSON stores outside the repository', () => {
    expect(() => assertIsolatedQaConfiguration(createQaEnv(qaHome))).not.toThrow();
  });

  test('allows mock authentication only for fully configured isolated QA', () => {
    const env = createQaEnv(qaHome);
    expect(isMockAuthAllowed(env)).toBe(true);

    expect(isMockAuthAllowed({ ...env, GLOBY_QA_MODE: 'false' })).toBe(false);
    expect(isMockAuthAllowed({ ...env, NODE_ENV: 'production' })).toBe(false);
    expect(isMockAuthAllowed({ ...env, RENDER_SERVICE_ID: 'render-123' })).toBe(false);
    expect(isMockAuthAllowed({ ...env, DATA_STORE_MODE: 'firebase' })).toBe(false);
    expect(isMockAuthAllowed({ ...env, DATABASE_URL: 'postgresql://unused' })).toBe(false);
    expect(isMockAuthAllowed({ ...env, HOST: '0.0.0.0' })).toBe(false);
    expect(isMockAuthAllowed({ ...env, PORT: '4000' })).toBe(false);
    expect(isMockAuthAllowed({ ...env, APP_URL: 'http://localhost:4001' })).toBe(false);
    expect(isMockAuthAllowed({ ...env, GLOBY_PASSWORD_RESET_TOKENS_FILE: undefined })).toBe(false);
    expect(isMockAuthAllowed({ ...env, RESEND_API_KEY: 'configured' })).toBe(false);
    expect(isMockAuthAllowed({ ...env, JWT_ACCESS_SECRET: 'weak-secret' })).toBe(false);
    expect(isMockAuthAllowed({ ...env, JWT_ACCESS_SECRET: 'A'.repeat(48) })).toBe(false);
    expect(isMockAuthAllowed({ ...env, JWT_REFRESH_SECRET: 'B'.repeat(48) })).toBe(false);
    expect(isMockAuthAllowed({ ...env, JWT_REFRESH_SECRET: env.JWT_ACCESS_SECRET })).toBe(false);
  });

  test('limits fallback authentication to loopback development or fully isolated QA', () => {
    expect(isDevelopmentFallbackAuthAllowed({ NODE_ENV: 'development' })).toBe(true);
    expect(isDevelopmentFallbackAuthAllowed({ NODE_ENV: 'development', HOST: '0.0.0.0' })).toBe(false);
    expect(isDevelopmentFallbackAuthAllowed({ NODE_ENV: 'production' })).toBe(false);
    expect(isDevelopmentFallbackAuthAllowed({ NODE_ENV: 'development', RENDER_SERVICE_ID: 'render-123' })).toBe(false);
    expect(isDevelopmentFallbackAuthAllowed({ NODE_ENV: 'test' })).toBe(false);
    expect(isDevelopmentFallbackAuthAllowed({
      NODE_ENV: 'test',
      GLOBY_SCHOOLS_FILE: path.join(qaHome, 'schools.json'),
      GLOBY_AUDIT_FILE: path.join(qaHome, 'audit-logs.json'),
    })).toBe(true);

    const qaEnv = createQaEnv(qaHome);
    expect(isDevelopmentFallbackAuthAllowed(qaEnv)).toBe(true);
    expect(isDevelopmentFallbackAuthAllowed({
      ...qaEnv,
      HOST: '0.0.0.0',
    })).toBe(false);
  });

  test.each([
    ['production runtime', (env) => { env.NODE_ENV = 'production'; }],
    ['non-loopback bind host', (env) => { env.HOST = '0.0.0.0'; }],
    ['unexpected QA port', (env) => { env.PORT = '4000'; }],
    ['unexpected public URL', (env) => { env.APP_URL = 'http://localhost:4001'; }],
    ['database connection', (env) => { env.DATABASE_URL = 'postgresql://not-used'; }],
    ['Firebase credentials', (env) => { env.FIREBASE_PRIVATE_KEY = 'not-a-real-key'; }],
    ['external payment provider', (env) => { env.PAYSTACK_SECRET_KEY = 'not-a-real-key'; }],
    ['non-JSON mode', (env) => { env.DATA_STORE_MODE = 'firebase'; }],
    ['missing school store', (env) => { delete env.GLOBY_SCHOOLS_FILE; }],
    ['missing audit store', (env) => { delete env.GLOBY_AUDIT_FILE; }],
    ['audit store outside QA home', (env) => { env.GLOBY_AUDIT_FILE = path.join(os.tmpdir(), 'outside-audit-logs.json'); }],
    ['repository data directory', (env) => { env.GLOBY_QA_HOME = path.resolve(__dirname, '..', '..', '..'); }],
    ['school store outside QA home', (env) => { env.GLOBY_SCHOOLS_FILE = path.join(os.tmpdir(), `outside-schools-${process.pid}.json`); }],
  ])('rejects unsafe %s configuration', (label, updateEnv) => {
    const env = createQaEnv(qaHome);
    updateEnv(env);
    expect(() => assertIsolatedQaConfiguration(env)).toThrow();
  });

  test('rejects a QA home symlinked into the repository', () => {
    const tempDirectory = createTempDirectory();
    try {
      const linkedHome = path.join(tempDirectory, 'repository');
      const repositoryRoot = path.resolve(__dirname, '..', '..', '..');
      fs.symlinkSync(repositoryRoot, linkedHome, 'junction');
      expect(() => assertIsolatedQaConfiguration(createQaEnv(linkedHome))).toThrow(/outside the repository/);
    } finally {
      fs.rmSync(tempDirectory, { recursive: true, force: true });
    }
  });

  test('rejects a configured store reached through a symlink into the repository', () => {
    const tempDirectory = createTempDirectory();
    try {
      const env = createQaEnv(tempDirectory);
      const linkedDirectory = path.join(tempDirectory, 'repository');
      const repositoryRoot = path.resolve(__dirname, '..', '..', '..');
      fs.symlinkSync(repositoryRoot, linkedDirectory, 'junction');
      env.GLOBY_SCHOOLS_FILE = path.join(linkedDirectory, 'package.json');
      expect(() => assertIsolatedQaConfiguration(env)).toThrow(/inside GLOBY_QA_HOME/);
    } finally {
      fs.rmSync(tempDirectory, { recursive: true, force: true });
    }
  });
});
