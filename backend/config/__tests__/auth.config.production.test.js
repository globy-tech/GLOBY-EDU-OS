const crypto = require('crypto');

describe('production JWT configuration', () => {
  const keys = ['NODE_ENV', 'GLOBY_QA_MODE', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];
  const testDataKeys = ['GLOBY_SCHOOLS_FILE', 'GLOBY_AUDIT_FILE'];
  let original;

  beforeEach(() => {
    original = Object.fromEntries([...keys, ...testDataKeys].map((key) => [key, process.env[key]]));
    keys.forEach((key) => delete process.env[key]);
    jest.resetModules();
  });

  afterEach(() => {
    [...keys, ...testDataKeys].forEach((key) => {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    });
    jest.resetModules();
  });

  function setValidSecrets() {
    process.env.JWT_ACCESS_SECRET = crypto.randomBytes(32).toString('hex');
    process.env.JWT_REFRESH_SECRET = crypto.randomBytes(32).toString('hex');
  }

  test('fails when the production access secret is missing', () => {
    process.env.NODE_ENV = 'production';
    process.env.JWT_REFRESH_SECRET = crypto.randomBytes(32).toString('hex');

    expect(() => require('../auth.config')).toThrow(/JWT_ACCESS_SECRET is required in production/);
  });

  test('fails when the production refresh secret is missing', () => {
    process.env.NODE_ENV = 'production';
    process.env.JWT_ACCESS_SECRET = crypto.randomBytes(32).toString('hex');

    expect(() => require('../auth.config')).toThrow(/JWT_REFRESH_SECRET is required in production/);
  });

  test.each([
    ['JWT_ACCESS_SECRET', 'dev_access_secret_replace_me'],
    ['JWT_REFRESH_SECRET', 'demo-refresh-password'],
  ])('rejects a development/default/demo value for %s', (key, value) => {
    process.env.NODE_ENV = 'production';
    setValidSecrets();
    process.env[key] = value;

    expect(() => require('../auth.config')).toThrow(new RegExp(`${key} must not use`));
  });

  test('fails when production access and refresh secrets are identical', () => {
    process.env.NODE_ENV = 'production';
    const secret = crypto.randomBytes(32).toString('hex');
    process.env.JWT_ACCESS_SECRET = secret;
    process.env.JWT_REFRESH_SECRET = secret;

    expect(() => require('../auth.config')).toThrow(/must be distinct in production/);
  });

  test('accepts valid distinct production secrets', () => {
    process.env.NODE_ENV = 'production';
    setValidSecrets();

    const config = require('../auth.config');

    expect(config.jwt.accessTokenSecret).toBe(process.env.JWT_ACCESS_SECRET);
    expect(config.jwt.refreshTokenSecret).toBe(process.env.JWT_REFRESH_SECRET);
    expect(config.jwt.accessTokenExpiresIn).toBe('15m');
    expect(config.jwt.refreshTokenExpiresIn).toBe('30d');
  });

  test('requires explicit secrets in ordinary development', () => {
    process.env.NODE_ENV = 'development';
    delete process.env.GLOBY_QA_MODE;
    delete process.env.JWT_ACCESS_SECRET;
    delete process.env.JWT_REFRESH_SECRET;
    expect(() => require('../auth.config')).toThrow(/JWT_ACCESS_SECRET is required/);
  });

  test('requires explicit secrets in isolated test runtime', () => {
    jest.resetModules();
    process.env.NODE_ENV = 'test';
    delete process.env.GLOBY_QA_MODE;
    delete process.env.JWT_ACCESS_SECRET;
    delete process.env.JWT_REFRESH_SECRET;
    expect(() => require('../auth.config')).toThrow(/JWT_ACCESS_SECRET is required/);

    jest.resetModules();
    setValidSecrets();
    const testConfig = require('../auth.config');
    expect(testConfig.jwt.accessTokenSecret).toBe(process.env.JWT_ACCESS_SECRET);
    expect(testConfig.jwt.refreshTokenSecret).toBe(process.env.JWT_REFRESH_SECRET);
    expect(testConfig.bcrypt.saltRounds).toBe(4);
  });

  test('rejects test runtime without external synthetic data paths', () => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_ACCESS_SECRET = crypto.randomBytes(32).toString('hex');
    process.env.JWT_REFRESH_SECRET = crypto.randomBytes(32).toString('hex');
    delete process.env.GLOBY_SCHOOLS_FILE;

    expect(() => require('../auth.config')).toThrow(/GLOBY_SCHOOLS_FILE is required in test mode/);
  });

  test.each([
    ['short', 'JWT_ACCESS_SECRET must be at least 32 bytes'],
    [`${'a'.repeat(32)}-demo`, 'JWT_ACCESS_SECRET must not use'],
    ['A'.repeat(48), 'JWT_ACCESS_SECRET must be at least 32 bytes'],
  ])('rejects weak development secrets', (secret, message) => {
    process.env.NODE_ENV = 'development';
    process.env.JWT_ACCESS_SECRET = secret;
    process.env.JWT_REFRESH_SECRET = crypto.randomBytes(32).toString('hex');
    expect(() => require('../auth.config')).toThrow(message);
  });

  test('fails closed when isolated QA secrets are missing', () => {
    process.env.NODE_ENV = 'development';
    process.env.GLOBY_QA_MODE = 'true';
    delete process.env.JWT_ACCESS_SECRET;
    delete process.env.JWT_REFRESH_SECRET;

    expect(() => require('../auth.config')).toThrow(/required in isolated QA mode/);
  });

  test('accepts strong, distinct secrets in isolated QA', () => {
    process.env.NODE_ENV = 'development';
    process.env.GLOBY_QA_MODE = 'true';
    setValidSecrets();

    const config = require('../auth.config');

    expect(config.jwt.accessTokenSecret).toBe(process.env.JWT_ACCESS_SECRET);
    expect(config.jwt.refreshTokenSecret).toBe(process.env.JWT_REFRESH_SECRET);
  });
});