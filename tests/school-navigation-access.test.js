const fs = require('fs');
const path = require('path');
const vm = require('vm');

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
const refreshAccessToken = readFunction(
  mainSource,
  'async function refreshAccessToken()',
  'function getDashboardPathForRole',
);
const schoolRenderer = mainSource.match(/async function renderSchoolDashboardPage[\s\S]*?(?=\n\/\/ Theme toggle handler)/)?.[0] || '';
const roleRenderer = mainSource.match(/async function renderRolePage[\s\S]*?(?=\nfunction normalizeSchoolSection)/)?.[0] || '';
const route = mainSource.match(/async function route\(\) \{[\s\S]*?(?=\nfunction attachAdminHandlers)/)?.[0] || '';

describe('protected school navigation access', () => {
  it('passes one validated school response to the school dashboard', () => {
    expect(accessCheck).toContain("role === 'teacher'");
    expect(accessCheck).toContain('fetchSchoolDetails(token, schoolId)');
    expect(route).toContain('const schoolAccess = await ensureSchoolAccessIsActive(navigationId, section);');
    expect(route).toContain('renderSchoolDashboardPage(section, navigationId, schoolAccess)');
    expect(schoolRenderer).toContain('Promise.resolve(validatedSchoolContext.schoolResult)');
    expect(schoolRenderer).toContain('fetchSchoolDetails(token, schoolId)');
  });

  it('verifies Teacher overview with the explicitly authorized Academic endpoint, never the school summary', async () => {
    const harness = createAccessHarness();

    await harness.verify(1, 'overview');

    expect(harness.fetchAcademicDashboardData).toHaveBeenCalledWith('token-a', 'school-a');
    expect(harness.fetchSchoolSummary).not.toHaveBeenCalled();
    expect(accessCheck).toMatch(/request = role === 'teacher'\s*\? fetchAcademicDashboardData\(token, schoolId\)/);
    expect(accessCheck).not.toContain("normalizedSection === 'overview'\n        ? await fetchSchoolSummary(token, schoolId)");
  });

  it('preserves School Authority summary access and leaves Super Admin verification unchanged', async () => {
    const authority = createAccessHarness({ role: 'school_authority' });
    await authority.verify(1, 'overview');
    expect(authority.fetchSchoolSummary).toHaveBeenCalledWith('token-a', 'school-a');

    const superAdmin = createAccessHarness({ role: 'super_admin' });
    await expect(superAdmin.verify(1, 'overview')).resolves.toBeNull();
    expect(superAdmin.fetchSchoolSummary).not.toHaveBeenCalled();
    expect(superAdmin.fetchAcademicDashboardData).not.toHaveBeenCalled();
    expect(route).toContain("if (current === 'admin' || current.startsWith('admin/'))");
  });

  it('reuses a successful verification across route generations without showing the overlay again', async () => {
    const harness = createAccessHarness();
    await harness.verify(1, 'overview');
    harness.setRouteGeneration(2);
    const reused = await harness.verify(2, 'overview');

    expect(harness.fetchAcademicDashboardData).toHaveBeenCalledTimes(1);
    expect(harness.renderCheckingPage).toHaveBeenCalledTimes(1);
    expect(reused.navigationId).toBe(2);
  });

  it.each([
    ['school', { schoolId: 'school-b' }],
    ['user/token', { token: 'token-b' }],
    ['role', { role: 'school_authority' }],
    ['session', { sessionExpiresAt: String(Date.now() + 30 * 60 * 1000) }],
  ])('does not reuse verification after the %s context changes', async (_label, change) => {
    const harness = createAccessHarness();
    await harness.verify(1, 'overview');
    harness.setIdentity(change);

    await harness.verify(1, 'overview');

    expect(harness.fetchAcademicDashboardData).toHaveBeenCalledTimes(change.role ? 1 : 2);
    if (change.role) expect(harness.fetchSchoolSummary).toHaveBeenCalledTimes(1);
  });

  it('rechecks after the successful verification TTL expires', async () => {
    jest.useFakeTimers();
    try {
      const harness = createAccessHarness();
      await harness.verify(1, 'overview');
      jest.advanceTimersByTime(60 * 1000 + 1);
      await harness.verify(1, 'overview');

      expect(harness.fetchAcademicDashboardData).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not cache failed verification, so a retry makes a new request', async () => {
    const harness = createAccessHarness();
    harness.fetchAcademicDashboardData
      .mockResolvedValueOnce({ ok: false, status: 503, data: { status: 'error' } })
      .mockResolvedValueOnce(teacherAccessResponse());

    expect((await harness.verify(1, 'overview')).blocked).toBe(true);
    const retried = await harness.verify(1, 'overview');

    expect(retried.schoolResult.data.status).toBe('ok');
    expect(harness.fetchAcademicDashboardData).toHaveBeenCalledTimes(2);
    expect(mainSource).toContain("root.querySelector('[data-school-access-retry]')?.addEventListener('click'");
    expect(mainSource).toMatch(/clearSchoolAccessVerificationCache\(\);\s*void route\(\);/);
  });

  it('deduplicates simultaneous checks and rejects a response for an outdated route', async () => {
    const harness = createAccessHarness();
    let resolveRequest;
    harness.fetchAcademicDashboardData.mockReturnValue(new Promise((resolve) => {
      resolveRequest = resolve;
    }));

    const first = harness.verify(1, 'overview');
    const duplicate = harness.verify(1, 'overview');
    expect(harness.fetchAcademicDashboardData).toHaveBeenCalledTimes(1);
    harness.setRouteGeneration(2);
    resolveRequest(teacherAccessResponse());

    await expect(first).resolves.toEqual({ stale: true });
    await expect(duplicate).resolves.toEqual({ stale: true });
    expect(harness.getRouteGeneration()).toBe(2);
  });

  it('routes invalidated sessions through the existing sign-in recovery guard', () => {
    expect(mainSource).toContain("document.addEventListener('globyedu-auth-expired'");
    expect(mainSource).toContain("if (location.hash !== '#/login') location.hash = '#/login';");
    expect(mainSource).toContain('href="#/login"');

    const authenticationCheck = readFunction(
      mainSource,
      'function isAuthenticated()',
      'function getAccessTokenExpiresAt',
    );
    const authenticationGuard = readFunction(
      mainSource,
      'function requireAuth()',
      '// Clear persisted authentication state when the user signs out.',
    );
    const expiredSession = new Map([
      ['globyedu_accessToken', 'expired-token'],
      ['globyedu_userRole', 'teacher'],
      ['globyedu_sessionExpiresAt', '1'],
    ]);
    const location = { pathname: '/', hash: '' };
    const clearAuthenticationState = jest.fn();
    const sandbox = {
      Date,
      localStorage: { getItem: (key) => expiredSession.get(key) || null },
      sessionStorage: { getItem: () => null },
      getAccessToken: () => expiredSession.get('globyedu_accessToken'),
      getUserRole: () => expiredSession.get('globyedu_userRole'),
      clearAuthenticationState,
      location,
    };
    vm.createContext(sandbox);
    vm.runInContext(`
      ${authenticationCheck}
      ${authenticationGuard}
      globalThis.requireAuthResult = requireAuth();
    `, sandbox);

    expect(sandbox.requireAuthResult).toBe(false);
    expect(clearAuthenticationState).toHaveBeenCalledTimes(1);
    expect(location.hash).toBe('#/login');
  });

  it('keeps a valid session after a missing refresh route, then signs out at token expiry', async () => {
    const startedAt = Date.now();
    const harness = createRefreshHarness({ ok: false, status: 404, data: {} });

    await harness.run();

    expect(harness.clearAuthenticationState).not.toHaveBeenCalled();
    expect(harness.location.hash).toBe('#/role/teacher/reports');
    expect(harness.window.setTimeout).toHaveBeenCalledTimes(1);
    const expiryDelay = harness.window.setTimeout.mock.calls[0][1];
    expect(expiryDelay).toBeLessThanOrEqual(harness.sessionExpiresAt - startedAt);
    expect(expiryDelay).toBeGreaterThan(harness.sessionExpiresAt - Date.now() - 1000);
    expect(harness.console.warn).toHaveBeenCalledTimes(1);

    harness.expireSession();

    expect(harness.clearAuthenticationState).toHaveBeenCalledTimes(1);
    expect(harness.location.hash).toBe('#/login');
  });

  it.each([400, 401])('still signs out immediately for an invalid refresh session (HTTP %s)', async (status) => {
    const harness = createRefreshHarness({ ok: false, status, data: {} });

    await harness.run();

    expect(harness.clearAuthenticationState).toHaveBeenCalledTimes(1);
    expect(harness.location.hash).toBe('#/login');
    expect(harness.window.setTimeout).not.toHaveBeenCalled();
  });

  it('does not let a missing-refresh timer sign out a subsequently replaced session', async () => {
    const harness = createRefreshHarness({ ok: false, status: 404, data: {} });

    await harness.run();
    harness.identity.set('globyedu_accessToken', 'new-token');
    harness.expireSession();

    expect(harness.clearAuthenticationState).not.toHaveBeenCalled();
    expect(harness.location.hash).toBe('#/role/teacher/reports');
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
    expect(roleRenderer).toContain('validatedSchoolContext && role !== \'teacher\'');
    expect(roleRenderer).toContain('await fetchSchoolDetails(token, schoolId)');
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
    expect(mainSource).toContain('context.verifiedUntil > Date.now()');
    expect(mainSource).toContain('cached.expiresAt > Date.now()');
    expect(schoolRenderer).toContain('navigationId !== routeGeneration ||');
    expect(roleRenderer).toContain('navigationId !== routeGeneration ||');
  });
});

function teacherAccessResponse() {
  return {
    ok: true,
    status: 200,
    data: {
      status: 'ok',
      school: {
        schoolId: 'school-a',
        status: 'active',
        schoolStatus: 'active',
        subscriptionStatus: 'active',
      },
    },
  };
}

function createAccessHarness({
  role = 'teacher',
  schoolId = 'school-a',
  token = 'token-a',
  sessionExpiresAt = String(Date.now() + 60 * 60 * 1000),
} = {}) {
  const identity = new Map([
    ['globyedu_schoolId', schoolId],
    ['globyedu_accessToken', token],
    ['globyedu_userRole', role],
    ['globyedu_sessionExpiresAt', sessionExpiresAt],
  ]);
  const fetchAcademicDashboardData = jest.fn().mockResolvedValue(teacherAccessResponse());
  const fetchSchoolSummary = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    data: { status: 'ok', summary: {} },
  });
  const sandbox = {
    Date,
    JSON,
    Map,
    Math,
    Number,
    Promise,
    String,
    localStorage: { getItem: (key) => identity.get(key) || null },
    getAccessToken: () => identity.get('globyedu_accessToken') || null,
    getUserRole: () => identity.get('globyedu_userRole') || null,
    getPlatformAdminFlag: () => false,
    getAccessTokenExpiresAt: () => 0,
    normalizeSchoolSection: (section) => section,
    fetchAcademicDashboardData,
    fetchSchoolSummary,
    fetchAdmissions: jest.fn().mockResolvedValue({ ok: true, data: { status: 'ok', admissions: [] } }),
    fetchSchoolDetails: jest.fn().mockResolvedValue(teacherAccessResponse()),
    renderSchoolAccessCheckingPage: jest.fn(),
    route: jest.fn(),
  };
  vm.createContext(sandbox);
  vm.runInContext(`
    let routeGeneration = 1;
    let schoolAccessVerificationCache = null;
    const schoolAccessVerificationRequests = new Map();
    const SCHOOL_ACCESS_VERIFICATION_TTL_MS = 60 * 1000;
    function clearSchoolAccessVerificationCache() {
      schoolAccessVerificationCache = null;
      schoolAccessVerificationRequests.clear();
    }
    ${accessCheck}
    globalThis.verify = ensureSchoolAccessIsActive;
    globalThis.setRouteGeneration = (value) => { routeGeneration = value; };
    globalThis.getRouteGeneration = () => routeGeneration;
  `, sandbox);

  return {
    fetchAcademicDashboardData,
    fetchSchoolSummary,
    renderCheckingPage: sandbox.renderSchoolAccessCheckingPage,
    verify: sandbox.verify,
    setRouteGeneration: sandbox.setRouteGeneration,
    getRouteGeneration: sandbox.getRouteGeneration,
    setIdentity(changes) {
      Object.entries(changes).forEach(([key, value]) => {
        const storageKey = key === 'schoolId' ? 'globyedu_schoolId'
          : key === 'token' ? 'globyedu_accessToken'
            : key === 'role' ? 'globyedu_userRole'
              : key === 'sessionExpiresAt' ? 'globyedu_sessionExpiresAt'
                : key;
        identity.set(storageKey, String(value));
      });
    },
  };
}

function createRefreshHarness(refreshResult) {
  const sessionExpiresAt = Date.now() + 60 * 1000;
  const identity = new Map([
    ['globyedu_accessToken', 'current-token'],
    ['globyedu_sessionExpiresAt', String(sessionExpiresAt)],
  ]);
  const clearAuthenticationState = jest.fn();
  const location = { hash: '#/role/teacher/reports' };
  let expireSession;
  const window = {
    setTimeout: jest.fn((callback) => {
      expireSession = callback;
      return 1;
    }),
  };
  const console = { warn: jest.fn(), error: jest.fn() };
  const sandbox = {
    Date,
    Math,
    Number,
    accessTokenRefreshTimer: null,
    localStorage: { getItem: (key) => identity.get(key) || null },
    getAccessToken: () => identity.get('globyedu_accessToken') || null,
    getAccessTokenExpiresAt: () => sessionExpiresAt,
    refreshAuthSession: jest.fn().mockResolvedValue(refreshResult),
    clearAuthenticationState,
    window,
    location,
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(
    `${refreshAccessToken}\nglobalThis.runRefresh = refreshAccessToken;`,
    sandbox,
  );
  return {
    run: () => sandbox.runRefresh(),
    identity,
    clearAuthenticationState,
    location,
    window,
    console,
    sessionExpiresAt,
    expireSession: () => expireSession?.(),
  };
}
