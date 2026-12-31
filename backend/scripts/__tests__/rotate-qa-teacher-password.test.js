const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const {
  QA_SCHOOL_ID,
  QA_TEACHER_USERNAME,
  QA_TEACHER_EMAIL,
  QA_TEACHER_ID,
  rotateQaTeacherPassword,
} = require('../rotate-qa-teacher-password');

function createFixture() {
  const qaHome = fs.mkdtempSync(path.join(os.tmpdir(), 'globy-qa-teacher-rotation-'));
  const schoolsFile = path.join(qaHome, 'schools.json');
  const auditFile = path.join(qaHome, 'audit-logs.json');
  const resetFile = path.join(qaHome, 'password-reset-tokens.json');
  const originalTeacher = {
    username: QA_TEACHER_USERNAME,
    email: QA_TEACHER_EMAIL,
    teacherId: QA_TEACHER_ID,
    role: 'teacher',
    status: 'active',
    emailVerified: true,
    passwordHash: 'old-hash',
    passwordNeedsReset: true,
    assignedClasses: ['QA-CLASS-01'],
  };
  const document = {
    metadata: { retained: true },
    schools: [
      {
        schoolId: QA_SCHOOL_ID,
        developmentOnly: true,
        schoolStatus: 'active',
        subscriptionStatus: 'trial',
        users: [originalTeacher, {
          username: 'other-qa-teacher',
          role: 'teacher',
          status: 'active',
          passwordHash: 'untouched-hash',
        }],
        classes: [{ classId: 'QA-CLASS-01' }],
        announcements: [{ title: 'Preserve this synthetic record' }],
      },
      {
        schoolId: 'GLB-QA-2026-TEST02',
        developmentOnly: true,
        users: [{ username: 'other-tenant-user', passwordHash: 'other-tenant-hash' }],
      },
    ],
  };
  const originalBytes = `${JSON.stringify(document, null, 2)}\n`;
  fs.writeFileSync(schoolsFile, originalBytes);
  fs.writeFileSync(auditFile, JSON.stringify({ logs: [] }));
  fs.writeFileSync(resetFile, JSON.stringify({ tokens: [] }));

  return {
    qaHome,
    schoolsFile,
    originalBytes,
    environment: {
      NODE_ENV: 'development',
      GLOBY_QA_MODE: 'true',
      HOST: '127.0.0.1',
      PORT: '4001',
      APP_URL: 'http://127.0.0.1:4001',
      DATA_STORE_MODE: 'json',
      GLOBY_QA_HOME: qaHome,
      GLOBY_SCHOOLS_FILE: schoolsFile,
      GLOBY_AUDIT_FILE: auditFile,
      GLOBY_PASSWORD_RESET_TOKENS_FILE: resetFile,
      DATABASE_URL: '',
      USE_REAL_DATABASE: '',
    },
  };
}

describe('isolated QA Teacher credential rotation', () => {
  let fixture;

  beforeEach(() => {
    fixture = createFixture();
  });

  afterEach(() => {
    fs.rmSync(fixture.qaHome, { recursive: true, force: true });
  });

  test('rotates one exact synthetic Teacher, verifies a backup, and preserves other QA data', async () => {
    const replacementPassword = `QA-Test-${crypto.randomBytes(12).toString('base64url')}-Aa1!`;
    const result = await rotateQaTeacherPassword({
      environment: fixture.environment,
      password: replacementPassword,
      saltRounds: 4,
    });

    expect(result).toMatchObject({
      ok: true,
      schoolId: QA_SCHOOL_ID,
      username: QA_TEACHER_USERNAME,
    });
    expect(fs.readFileSync(result.backupFile, 'utf8')).toBe(fixture.originalBytes);

    const updated = JSON.parse(fs.readFileSync(fixture.schoolsFile, 'utf8'));
    const targetSchool = updated.schools.find((school) => school.schoolId === QA_SCHOOL_ID);
    const targetTeacher = targetSchool.users.find((user) => user.username === QA_TEACHER_USERNAME);
    expect(await bcrypt.compare(replacementPassword, targetTeacher.passwordHash)).toBe(true);
    expect(targetTeacher.passwordNeedsReset).toBe(false);
    expect(targetTeacher.assignedClasses).toEqual(['QA-CLASS-01']);
    expect(targetSchool.users.find((user) => user.username === 'other-qa-teacher').passwordHash).toBe('untouched-hash');
    expect(updated.schools.find((school) => school.schoolId === 'GLB-QA-2026-TEST02').users[0].passwordHash).toBe('other-tenant-hash');
    expect(updated.metadata).toEqual({ retained: true });
    expect(targetSchool.classes).toEqual([{ classId: 'QA-CLASS-01' }]);
    expect(targetSchool.announcements).toEqual([{ title: 'Preserve this synthetic record' }]);

    const credential = fs.readFileSync(result.credentialFile, 'utf8');
    expect(credential).toContain(`School ID: ${QA_SCHOOL_ID}`);
    expect(credential).toContain(`Teacher: ${QA_TEACHER_EMAIL}`);
    expect(credential).toContain(`Password: ${replacementPassword}`);
  });

  test('fails closed outside isolated QA mode without changing the store', async () => {
    const original = fs.readFileSync(fixture.schoolsFile, 'utf8');
    await expect(rotateQaTeacherPassword({
      environment: { ...fixture.environment, GLOBY_QA_MODE: 'false' },
      password: 'QA-Test-Password1!',
    })).rejects.toThrow(/isolated QA mode/i);
    expect(fs.readFileSync(fixture.schoolsFile, 'utf8')).toBe(original);
  });

  test('refuses ambiguous target Teacher records without changing the store', async () => {
    const original = JSON.parse(fs.readFileSync(fixture.schoolsFile, 'utf8'));
    original.schools[0].users.push({ ...original.schools[0].users[0] });
    fs.writeFileSync(fixture.schoolsFile, JSON.stringify(original));
    const ambiguous = fs.readFileSync(fixture.schoolsFile, 'utf8');
    await expect(rotateQaTeacherPassword({
      environment: fixture.environment,
      password: 'QA-Test-Password1!',
      saltRounds: 4,
    })).rejects.toThrow(/missing or ambiguous/i);
    expect(fs.readFileSync(fixture.schoolsFile, 'utf8')).toBe(ambiguous);
  });
});
