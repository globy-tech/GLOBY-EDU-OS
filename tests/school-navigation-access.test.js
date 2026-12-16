const fs = require('fs');
const path = require('path');

const mainSource = fs.readFileSync(
  path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'main.js'),
  'utf8',
);
const schoolApiSource = fs.readFileSync(
  path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'api', 'school.js'),
  'utf8',
);
function readFunction(source, functionStart, nextDeclaration) {
  const start = source.indexOf(functionStart);
  const end = source.indexOf(nextDeclaration, start);
  return start >= 0 && end > start ? source.slice(start, end) : '';
}

const accessCheck = readFunction(
  mainSource,
  'async function ensureSchoolAccessIsActive',
  'const TEACHER_ASSIGNABLE_CLASS_OPTIONS',
);
const schoolRenderer = mainSource.match(/async function renderSchoolDashboardPage[\s\S]*?(?=\n\/\/ Theme toggle handler)/)?.[0] || '';
const roleRenderer = mainSource.match(/async function renderRolePage[\s\S]*?(?=\nfunction normalizeSchoolSection)/)?.[0] || '';
const route = mainSource.match(/async function route\(\) \{[\s\S]*?(?=\nfunction attachAdminHandlers)/)?.[0] || '';

describe('protected school navigation access', () => {
  it('passes one validated school response to the school dashboard', () => {
    expect(accessCheck).toContain('fetchSchoolDetails(token, schoolId)');
    expect(route).toContain('const schoolAccess = await ensureSchoolAccessIsActive(navigationId, section);');
    expect(route).toContain('renderSchoolDashboardPage(section, navigationId, schoolAccess)');
    expect(schoolRenderer).toContain('Promise.resolve(validatedSchoolContext.schoolResult)');
    expect(schoolRenderer).toContain('fetchSchoolDetails(token, schoolId)');
  });

  it('loads Academic navigation through one compact request and preserves stale-navigation checks', () => {
    expect(accessCheck).toContain("normalizedSection === 'academic'");
    expect(accessCheck).toContain('fetchAcademicDashboardData(token, schoolId)');
    expect(route).toContain('ensureSchoolAccessIsActive(navigationId, section)');
    expect(schoolRenderer).toContain('fetchAcademicDashboardData(token, schoolId)');
    expect(schoolRenderer).not.toContain('academicEntityTypes');
    expect(schoolRenderer).toContain('navigationId !== routeGeneration ||');
    expect(schoolApiSource).toContain('/academic-dashboard');
  });

  it.each(['teacher', 'student'])('%s navigation retains role-bound server access checks', (role) => {
    expect(accessCheck).toContain("['school_authority', 'teacher', 'student'].includes(role)");
    expect(accessCheck).toContain('schoolResult: result');
    expect(roleRenderer).toContain('validatedSchoolContext.schoolResult');
    expect(route).toContain('if (role && authenticatedRole && authenticatedRole !== role)');
    expect(route).toContain('renderRolePage(role || \'super_admin\', section || \'overview\', navigationId, schoolAccess)');
  });

  it('continues to block suspended and inactive schools', () => {
    expect(accessCheck).toContain("['suspended', 'inactive', 'blocked', 'disabled'].includes(schoolStatus)");
    expect(accessCheck).toContain("['expired', 'suspended', 'inactive', 'blocked', 'disabled'].includes(subscriptionStatus)");
    expect(accessCheck).toContain("restrictionCode === 'ACCOUNT_SUSPENDED'");
    expect(route).toContain('renderSuspendedSchoolPage(schoolAccess.suspension)');
  });

  it('fails closed when school access cannot be verified', () => {
    expect(accessCheck).toContain('normalizedSection !== \'overview\'');
    expect(accessCheck).toContain('normalizedSection !== \'admissions\'');
    expect(accessCheck).toContain('return { blocked: true };');
    expect(route).toContain('else renderSchoolAccessUnavailablePage();');
    expect(route).toMatch(/if \(schoolAccess\?\.blocked\) \{[\s\S]*?return;[\s\S]*?renderSchoolDashboardPage/);
  });

  it('rejects stale navigation and school context before rendering', () => {
    expect(accessCheck).toContain('if (navigationId !== routeGeneration) return { stale: true };');
    expect(mainSource).toContain('context.schoolId === schoolId');
    expect(mainSource).toContain('context.token === token');
    expect(mainSource).toContain('context.role === role');
    expect(mainSource).toContain('context.navigationId === navigationId');
    expect(schoolRenderer).toContain('navigationId !== routeGeneration ||');
    expect(roleRenderer).toContain('navigationId !== routeGeneration ||');
  });
});
