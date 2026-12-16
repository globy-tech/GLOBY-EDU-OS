const fs = require('fs');
const path = require('path');
const UNSAFE_JWT_SECRET_PATTERN = /(?:^|[^a-z0-9])(?:dev(?:elopment)?|test|demo|default|sample|example|placeholder|replace(?:[_ -]?me)?|change[_ -]?me|password|secret)(?:$|[^a-z0-9])/i;

function isWithin(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function resolveCanonicalPath(candidate) {
  let current = path.resolve(candidate);
  const suffix = [];

  while (current !== path.dirname(current)) {
    try {
      fs.lstatSync(current);
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
      const parent = path.dirname(current);
      if (parent === current) throw error;
      suffix.unshift(path.basename(current));
      current = parent;
      continue;
    }

    const canonicalPath = fs.realpathSync.native(current);
    if (suffix.length && !fs.statSync(canonicalPath).isDirectory()) {
      throw new Error(`[qa-config] Path parent is not a directory: ${current}.`);
    }
    return path.resolve(canonicalPath, ...suffix);
  }

  return path.resolve(fs.realpathSync.native(current), ...suffix);
}

function assertTestDataFilePath(env, variable, backendRoot = path.resolve(__dirname, '..')) {
  if (env.NODE_ENV !== 'test') return;

  const configuredPath = String(env[variable] || '').trim();
  if (!configuredPath) {
    const error = new Error(`[qa-config] ${variable} is required in test mode; repository data cannot be used.`);
    error.code = 'ERR_UNSAFE_TEST_DATA_PATH';
    throw error;
  }

  const repositoryRoot = resolveCanonicalPath(path.resolve(backendRoot, '..'));
  const resolvedPath = resolveCanonicalPath(configuredPath);
  if (isWithin(repositoryRoot, resolvedPath)) {
    const error = new Error(`[qa-config] ${variable} must be outside the repository in test mode.`);
    error.code = 'ERR_UNSAFE_TEST_DATA_PATH';
    throw error;
  }
}

const EXTERNAL_SERVICE_VARIABLES = [
  'FIREBASE_PROJECT_ID',
  'FIREBASE_CLIENT_EMAIL',
  'FIREBASE_PRIVATE_KEY',
  'FIREBASE_API_KEY',
  'FIREBASE_AUTH_DOMAIN',
  'FIREBASE_APP_ID',
  'GCLOUD_PROJECT',
  'GOOGLE_CLOUD_PROJECT',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'CLOUDFLARE_R2_ACCOUNT_ID',
  'CLOUDFLARE_R2_ENDPOINT',
  'CLOUDFLARE_R2_ACCESS_KEY_ID',
  'CLOUDFLARE_R2_SECRET_ACCESS_KEY',
  'CLOUDFLARE_R2_BUCKET',
  'PAYSTACK_SECRET_KEY',
  'PAYSTACK_WEBHOOK_SECRET',
  'SMTP_HOST',
  'SMTP_USER',
  'SMTP_PASSWORD',
  'RESEND_API_KEY',
  'BREVO_API_KEY',
  'SENDGRID_API_KEY',
  'MAILGUN_API_KEY',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
];

function assertIsolatedQaConfiguration(env = process.env, backendRoot = path.resolve(__dirname, '..')) {
  if (String(env.GLOBY_QA_MODE || '').trim().toLowerCase() !== 'true') return;

  if (String(env.NODE_ENV || '').trim().toLowerCase() === 'production' || String(env.RENDER_SERVICE_ID || '').trim()) {
    throw new Error('[qa-config] Isolated QA mode is disabled in production.');
  }
  if (String(env.HOST || '').trim() !== '127.0.0.1' ||
      String(env.PORT || '').trim() !== '4001' ||
      String(env.APP_URL || '').trim() !== 'http://127.0.0.1:4001') {
    throw new Error('[qa-config] Isolated QA mode must bind to 127.0.0.1 on port 4001.');
  }
  if (String(env.DATA_STORE_MODE || '').trim().toLowerCase() !== 'json') {
    throw new Error('[qa-config] Isolated QA mode requires DATA_STORE_MODE=json.');
  }
  if (String(env.DATABASE_URL || '').trim() || String(env.USE_REAL_DATABASE || '').trim().toLowerCase() === 'true') {
    throw new Error('[qa-config] Isolated QA mode cannot use a database connection.');
  }
  const configuredExternalServices = EXTERNAL_SERVICE_VARIABLES.filter((variable) => String(env[variable] || '').trim());
  if (configuredExternalServices.length) {
    throw new Error(`[qa-config] Isolated QA mode cannot use external services: ${configuredExternalServices.join(', ')}.`);
  }

  const repositoryRoot = resolveCanonicalPath(path.resolve(backendRoot, '..'));
  const qaHome = String(env.GLOBY_QA_HOME || '').trim();
  if (!qaHome) throw new Error('[qa-config] GLOBY_QA_HOME is required in isolated QA mode.');
  const resolvedQaHome = resolveCanonicalPath(qaHome);
  if (isWithin(repositoryRoot, resolvedQaHome)) {
    throw new Error('[qa-config] Isolated QA data must be outside the repository.');
  }

  const configuredFiles = [
    'GLOBY_SCHOOLS_FILE',
    'GLOBY_AUDIT_FILE',
    'GLOBY_PASSWORD_RESET_TOKENS_FILE',
  ];
  for (const variable of configuredFiles) {
    const configuredPath = String(env[variable] || '').trim();
    if (!configuredPath) throw new Error(`[qa-config] ${variable} is required in isolated QA mode.`);
    const resolvedPath = resolveCanonicalPath(configuredPath);
    if (!isWithin(resolvedQaHome, resolvedPath) || resolvedPath === resolvedQaHome) {
      throw new Error(`[qa-config] ${variable} must be inside GLOBY_QA_HOME.`);
    }
  }
}

function isStrongJwtSecret(value) {
  const secret = String(value || '').trim();
  if (Buffer.byteLength(secret, 'utf8') < 32) return false;
  if (UNSAFE_JWT_SECRET_PATTERN.test(secret)) return false;

  const frequencies = new Map();
  for (const character of secret) {
    frequencies.set(character, (frequencies.get(character) || 0) + 1);
  }
  let entropy = 0;
  for (const count of frequencies.values()) {
    const probability = count / secret.length;
    entropy -= probability * Math.log2(probability);
  }
  return entropy >= 3.5;
}

function isUnsafeJwtSecret(value) {
  return UNSAFE_JWT_SECRET_PATTERN.test(String(value || '').trim());
}

function isMockAuthAllowed(env = process.env, backendRoot = path.resolve(__dirname, '..')) {
  if (String(env.NODE_ENV || '').trim().toLowerCase() === 'production') return false;
  if (String(env.RENDER_SERVICE_ID || '').trim()) return false;
  if (String(env.GLOBY_QA_MODE || '').trim().toLowerCase() !== 'true') return false;
  const accessSecret = String(env.JWT_ACCESS_SECRET || '').trim();
  const refreshSecret = String(env.JWT_REFRESH_SECRET || '').trim();
  if (!isStrongJwtSecret(accessSecret) || !isStrongJwtSecret(refreshSecret) || accessSecret === refreshSecret) return false;

  try {
    assertIsolatedQaConfiguration(env, backendRoot);
    return true;
  } catch {
    return false;
  }
}

function isDevelopmentFallbackAuthAllowed(env = process.env, backendRoot = path.resolve(__dirname, '..')) {
  const nodeEnvironment = String(env.NODE_ENV || '').trim().toLowerCase();
  if (!['development', 'test'].includes(nodeEnvironment) || String(env.RENDER_SERVICE_ID || '').trim()) return false;

  const host = String(env.HOST || '127.0.0.1').trim().toLowerCase();
  if (!['127.0.0.1', '::1', 'localhost'].includes(host)) return false;

  const qaMode = String(env.GLOBY_QA_MODE || '').trim().toLowerCase();
  if (qaMode === 'true') return isMockAuthAllowed(env, backendRoot);
  if (qaMode && qaMode !== 'false') return false;
  if (nodeEnvironment === 'test') {
    try {
      assertTestDataFilePath(env, 'GLOBY_SCHOOLS_FILE', backendRoot);
      assertTestDataFilePath(env, 'GLOBY_AUDIT_FILE', backendRoot);
    } catch {
      return false;
    }
  }
  return true;
}

module.exports = {
  assertIsolatedQaConfiguration,
  isMockAuthAllowed,
  isDevelopmentFallbackAuthAllowed,
  isStrongJwtSecret,
  isUnsafeJwtSecret,
  assertTestDataFilePath,
  EXTERNAL_SERVICE_VARIABLES,
};
