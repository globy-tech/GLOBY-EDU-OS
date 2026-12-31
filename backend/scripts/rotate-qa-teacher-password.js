const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const bcrypt = require('bcrypt');
const { assertIsolatedQaConfiguration } = require('../config/qa-config');

const QA_SCHOOL_ID = 'GLB-QA-2026-TEST01';
const QA_TEACHER_USERNAME = 'T-001-BAD';
const QA_TEACHER_EMAIL = 'qa-teacher-1@globyedu.test';
const QA_TEACHER_ID = 'T-001-BAD';

function isStrongPassword(password) {
  return /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/.test(String(password || ''));
}

function generateStrongPassword() {
  const password = `QA-${crypto.randomBytes(24).toString('base64url')}-Aa1!`;
  if (!isStrongPassword(password)) throw new Error('Generated QA credential did not meet the password policy.');
  return password;
}

function resolveQaEnvironment(source = process.env) {
  if (String(source.NODE_ENV || '').trim().toLowerCase() === 'production' ||
      String(source.RENDER_SERVICE_ID || '').trim()) {
    throw new Error('QA credential rotation is disabled in production environments.');
  }

  const localDataRoot = source.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const qaHome = path.resolve(source.GLOBY_QA_HOME || path.join(localDataRoot, 'GlobyEdu-QA'));
  const environment = {
    NODE_ENV: 'development',
    GLOBY_QA_MODE: 'true',
    HOST: '127.0.0.1',
    PORT: '4001',
    APP_URL: 'http://127.0.0.1:4001',
    DATA_STORE_MODE: 'json',
    GLOBY_QA_HOME: qaHome,
    GLOBY_SCHOOLS_FILE: path.join(qaHome, 'schools.json'),
    GLOBY_AUDIT_FILE: path.join(qaHome, 'audit-logs.json'),
    GLOBY_PASSWORD_RESET_TOKENS_FILE: path.join(qaHome, 'password-reset-tokens.json'),
    DATABASE_URL: '',
    USE_REAL_DATABASE: '',
  };
  assertIsolatedQaConfiguration(environment, path.resolve(__dirname, '..'));
  return environment;
}

function resolveQaPaths(environment) {
  if (String(environment.GLOBY_QA_MODE || '').trim().toLowerCase() !== 'true') {
    throw new Error('QA Teacher credential rotation is restricted to isolated QA mode.');
  }
  assertIsolatedQaConfiguration(environment, path.resolve(__dirname, '..'));

  const qaHome = path.resolve(environment.GLOBY_QA_HOME);
  return {
    qaHome,
    schoolsFile: path.resolve(environment.GLOBY_SCHOOLS_FILE),
  };
}

function writeAtomic(filePath, contents) {
  const temporaryPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temporaryPath, contents, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    fs.renameSync(temporaryPath, filePath);
    fs.chmodSync(filePath, 0o600);
  } catch (error) {
    try {
      if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    } catch {
      // Preserve the original failure.
    }
    throw error;
  }
}

function writeNewPrivateFile(filePath, contents) {
  try {
    fs.writeFileSync(filePath, contents, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    fs.chmodSync(filePath, 0o600);
  } catch (error) {
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // Preserve the original failure.
    }
    throw error;
  }
}

function createVerifiedBackup(schoolsFile) {
  const original = fs.readFileSync(schoolsFile);
  const backupPath = `${schoolsFile}.qa-backup-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(4).toString('hex')}`;
  fs.copyFileSync(schoolsFile, backupPath, fs.constants.COPYFILE_EXCL);
  const backup = fs.readFileSync(backupPath);
  const originalDigest = crypto.createHash('sha256').update(original).digest();
  const backupDigest = crypto.createHash('sha256').update(backup).digest();
  if (!crypto.timingSafeEqual(originalDigest, backupDigest)) {
    throw new Error('QA school-store backup verification failed; no account changes were made.');
  }
  return { backupPath, original };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function comparableDocument(document) {
  const comparable = clone(document);
  const school = comparable.schools.find((entry) => entry.schoolId === QA_SCHOOL_ID);
  const teacher = school.users.find((user) => user.username === QA_TEACHER_USERNAME && user.role === 'teacher');
  delete teacher.passwordHash;
  delete teacher.passwordNeedsReset;
  delete teacher.passwordChangedAt;
  return comparable;
}

async function rotateQaTeacherPassword(options = {}) {
  const environment = options.environment || resolveQaEnvironment();
  const { qaHome, schoolsFile } = resolveQaPaths(environment);
  for (const file of [
    schoolsFile,
    path.join(qaHome, 'audit-logs.json'),
    path.join(qaHome, 'password-reset-tokens.json'),
  ]) {
    if (!fs.statSync(file).isFile()) throw new Error('The isolated QA data source is incomplete.');
  }

  const originalBytes = fs.readFileSync(schoolsFile);
  const document = JSON.parse(originalBytes.toString('utf8'));
  const schools = Array.isArray(document.schools) ? document.schools : [];
  const matchingSchools = schools.filter((school) => school.schoolId === QA_SCHOOL_ID);
  if (matchingSchools.length !== 1) throw new Error('The synthetic QA school is missing or ambiguous.');

  const school = matchingSchools[0];
  if (school.developmentOnly !== true ||
      !['active', 'trial'].includes(String(school.subscriptionStatus || '').toLowerCase()) ||
      String(school.schoolStatus || school.status || '').toLowerCase() !== 'active') {
    throw new Error('The target school is not an active isolated QA school.');
  }
  if (!Array.isArray(school.users)) throw new Error('The target QA school has no user records.');

  const matchingTeachers = school.users.filter((user) =>
    String(user.username || '').toLowerCase() === QA_TEACHER_USERNAME.toLowerCase() ||
    String(user.email || '').toLowerCase() === QA_TEACHER_EMAIL.toLowerCase()
  );
  if (matchingTeachers.length !== 1) throw new Error('The synthetic Teacher account is missing or ambiguous.');

  const teacher = matchingTeachers[0];
  if (teacher.role !== 'teacher' || teacher.username !== QA_TEACHER_USERNAME ||
      teacher.email !== QA_TEACHER_EMAIL || teacher.teacherId !== QA_TEACHER_ID ||
      teacher.status !== 'active' || teacher.emailVerified !== true ||
      typeof teacher.passwordHash !== 'string' || teacher.passwordHash.length === 0) {
    throw new Error('The target synthetic Teacher account is not eligible for QA credential rotation.');
  }

  const password = options.password || generateStrongPassword();
  if (!isStrongPassword(password)) throw new Error('Replacement QA password does not meet the password policy.');

  const saltRounds = Number(options.saltRounds || 12);
  if (!Number.isInteger(saltRounds) || saltRounds < 4 || saltRounds > 15) {
    throw new Error('QA password hashing cost must be an integer from 4 through 15.');
  }

  const backup = createVerifiedBackup(schoolsFile);
  const credentialFile = path.join(
    qaHome,
    `teacher-session-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(4).toString('hex')}.txt`,
  );
  let credentialCreated = false;
  let storeWriteAttempted = false;

  try {
    const newHash = await (options.hashPassword || ((value) => bcrypt.hash(value, saltRounds)))(password);
    teacher.passwordHash = newHash;
    teacher.passwordNeedsReset = false;
    teacher.passwordChangedAt = new Date().toISOString();

    const credentialContents = [
      'GlobyEdu isolated QA Teacher session',
      `School ID: ${QA_SCHOOL_ID}`,
      `Teacher: ${QA_TEACHER_EMAIL}`,
      `Teacher ID: ${QA_TEACHER_ID}`,
      `Password: ${password}`,
      '',
    ].join('\n');
    writeNewPrivateFile(credentialFile, credentialContents);
    credentialCreated = true;

    storeWriteAttempted = true;
    writeAtomic(schoolsFile, `${JSON.stringify(document, null, 2)}\n`);

    const updatedDocument = JSON.parse(fs.readFileSync(schoolsFile, 'utf8'));
    const updatedSchool = updatedDocument.schools.find((entry) => entry.schoolId === QA_SCHOOL_ID);
    const updatedTeacher = updatedSchool?.users?.find((user) =>
      user.username === QA_TEACHER_USERNAME && user.email === QA_TEACHER_EMAIL && user.role === 'teacher'
    );
    if (!updatedTeacher?.passwordHash || !(await bcrypt.compare(password, updatedTeacher.passwordHash))) {
      throw new Error('The new QA Teacher credential failed post-write verification.');
    }
    assert.deepStrictEqual(
      comparableDocument(updatedDocument),
      comparableDocument(JSON.parse(originalBytes.toString('utf8'))),
    );

    return {
      ok: true,
      schoolId: QA_SCHOOL_ID,
      username: QA_TEACHER_USERNAME,
      credentialFile,
      backupFile: backup.backupPath,
    };
  } catch (error) {
    const recoveryErrors = [];
    if (storeWriteAttempted) {
      try {
        writeAtomic(schoolsFile, backup.original.toString('utf8'));
      } catch (recoveryError) {
        recoveryErrors.push(recoveryError.message);
      }
    }
    if (credentialCreated && fs.existsSync(credentialFile)) {
      try {
        fs.unlinkSync(credentialFile);
      } catch (recoveryError) {
        recoveryErrors.push(recoveryError.message);
      }
    }
    if (recoveryErrors.length) {
      throw new Error(
        `QA Teacher credential rotation failed and automatic recovery was incomplete. Verified backup: ${backup.backupPath}. Recovery issue: ${recoveryErrors.join('; ')}`,
        { cause: error },
      );
    }
    throw error;
  }
}

async function main() {
  const result = await rotateQaTeacherPassword();
  process.stdout.write(
    `Rotated the isolated synthetic Teacher credential. Private credential file: ${result.credentialFile}\nVerified recovery backup: ${result.backupFile}\nCredential values are not displayed.\n`,
  );
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`QA Teacher credential rotation refused: ${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  QA_SCHOOL_ID,
  QA_TEACHER_USERNAME,
  QA_TEACHER_EMAIL,
  QA_TEACHER_ID,
  generateStrongPassword,
  resolveQaEnvironment,
  rotateQaTeacherPassword,
};
