// Centralized configuration for authentication-related settings.
// Keep secrets explicit outside isolated test execution.

const {
  assertTestDataFilePath,
  isStrongJwtSecret,
  isUnsafeJwtSecret,
} = require('./qa-config');

const nodeEnvironment = String(process.env.NODE_ENV || '').trim().toLowerCase();
const isQaMode = String(process.env.GLOBY_QA_MODE || '').trim().toLowerCase() === 'true';
const isProduction = nodeEnvironment === 'production';

if (nodeEnvironment === 'test') {
  assertTestDataFilePath(process.env, 'GLOBY_SCHOOLS_FILE');
  assertTestDataFilePath(process.env, 'GLOBY_AUDIT_FILE');
}

function assertConfiguredJwtSecret(name, value, environment) {
  const secret = String(value || '').trim();
  if (!secret) {
    throw new Error(`[auth.config] ${name} is required in ${environment}.`);
  }
  if (isUnsafeJwtSecret(secret)) {
    throw new Error(`[auth.config] ${name} must not use a development, default, demo, or placeholder value.`);
  }
  if (!isStrongJwtSecret(secret)) {
    throw new Error(`[auth.config] ${name} must be at least 32 bytes.`);
  }
  return secret;
}

function assertProductionJwtConfiguration(env = process.env) {
  const accessSecret = assertConfiguredJwtSecret('JWT_ACCESS_SECRET', env.JWT_ACCESS_SECRET, 'production');
  const refreshSecret = assertConfiguredJwtSecret('JWT_REFRESH_SECRET', env.JWT_REFRESH_SECRET, 'production');

  if (accessSecret === refreshSecret) {
    throw new Error('[auth.config] JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct in production.');
  }
}

function resolveJwtSecret(name) {
  const configured = String(process.env[name] || '').trim();
  if (configured) {
    return assertConfiguredJwtSecret(name, configured, isProduction ? 'production' : 'development');
  }
  throw new Error(`[auth.config] ${name} is required${isQaMode ? ' in isolated QA mode' : ''}.`);
}

if (isProduction) {
  assertProductionJwtConfiguration();
}

const accessTokenSecret = resolveJwtSecret('JWT_ACCESS_SECRET');
const refreshTokenSecret = resolveJwtSecret('JWT_REFRESH_SECRET');
if (accessTokenSecret === refreshTokenSecret) {
  throw new Error('[auth.config] JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct.');
}

module.exports = {
  jwt: {
    // In production, prefer RS256 keys and store them securely (KMS, vault).
    accessTokenSecret,
    refreshTokenSecret,
    accessTokenExpiresIn: process.env.JWT_ACCESS_EXPIRES || '15m',
    refreshTokenExpiresIn: process.env.JWT_REFRESH_EXPIRES || '30d',
  },
  bcrypt: {
    saltRounds: parseInt(process.env.BCRYPT_SALT_ROUNDS || (nodeEnvironment === 'test' ? '4' : '12'), 10),
  },
  tokens: {
    // Email token TTL in minutes
    emailTokenMinutes: parseInt(process.env.EMAIL_TOKEN_MINUTES || '60', 10),
  },
};
