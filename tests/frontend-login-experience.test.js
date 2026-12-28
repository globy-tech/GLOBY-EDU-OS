/* eslint-env jest */
/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('fs');
const path = require('path');

describe('login experience', () => {
  it('renders the required school authority, teacher, and student login fields while preserving the secure-session option', () => {
    const loginSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'pages', 'login.js'), 'utf8');
    const mainSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'main.js'), 'utf8');

    expect(loginSource).toContain('School Authority');
    expect(loginSource).toContain('Teacher');
    expect(loginSource).toContain('Student');
    expect(loginSource).not.toContain('super-admin-portal');
    expect(loginSource).not.toContain('Super Admin Login');
    expect(loginSource).toContain('School ID');
    expect(mainSource).toContain("identifierLabel: 'Email address'");
    expect(mainSource).toContain("identifierPlaceholder: 'teacher@school.edu'");
    expect(mainSource).toContain("identifierLabel: 'Student ID'");
    expect(loginSource).not.toContain('Student name');
    expect(loginSource).not.toContain('Teacher name');
    expect(loginSource).not.toContain('School Name');
    expect(loginSource).toContain('Keep me signed in on this device.');
    expect(loginSource).toContain('Google Sign In');
  });

  it('limits Google sign-in to School Authority and Teachers and handles cancellation and network failures', () => {
    const mainSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'main.js'), 'utf8');
    const loginSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'pages', 'login.js'), 'utf8');

    expect(mainSource).toContain("school_authority: {");
    expect(mainSource).toContain("student: {");
    expect(mainSource).toContain("teacher: {");
    expect(mainSource).toMatch(/school_authority:\s*\{[\s\S]*?googleEnabled: true/);
    expect(mainSource).toMatch(/teacher:\s*\{[\s\S]*?googleEnabled: true/);
    expect(mainSource).toMatch(/student:\s*\{[\s\S]*?googleEnabled: false/);
    expect(mainSource).toMatch(/platform_admin:\s*\{[\s\S]*?googleEnabled: false/);
    expect(mainSource).toContain("['school_authority', 'teacher'].includes(role)");
    expect(mainSource).toContain("googleButton.classList.toggle('inline-flex', config.googleEnabled);");
    expect(loginSource).toMatch(/id="google-signin"[^>]*class="hidden /);
    expect(mainSource).toContain('response = await studentLogin(schoolId, username, password);');
    expect(mainSource).not.toContain('Enter your Student ID before using Google sign in.');
    expect(mainSource).not.toContain('student-connect-google');
    expect(mainSource).not.toContain('const credential = await firebaseLinkGoogle();');
    expect(mainSource).toContain('firebaseLinkGoogleToCurrentUser');
    expect(mainSource).toContain('teacher-connect-google');
    expect(mainSource).toContain('Google sign-in was cancelled.');
    expect(mainSource).toContain('A network error interrupted Google sign-in.');
    expect(mainSource).toContain('await firebaseSignOutUser();');
    expect(loginSource).toContain('aria-label="Sign in with Google"');
    expect(loginSource).toContain('disabled:cursor-not-allowed');
  });

  it('keeps responsive navigation and footer content from forcing tablet overflow', () => {
    const navbarSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'components', 'navbar.js'), 'utf8');
    const footerSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'components', 'footer.js'), 'utf8');

    expect(navbarSource).toContain('xl:flex');
    expect(navbarSource).toContain('xl:hidden');
    expect(footerSource).toContain('flex flex-wrap gap-x-3 gap-y-2');
  });

  it('lazy-loads dashboard modules and defers nonessential login startup work', () => {
    const mainSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'main.js'), 'utf8');

    expect(mainSource).not.toMatch(/import\s*\{\s*SchoolDashboardPage[\s\S]*\}\s*from\s*['"]\.\/pages\/school-dashboard\.js['"]/);
    expect(mainSource).not.toMatch(/import\s*\{\s*AdminPage[\s\S]*\}\s*from\s*['"]\.\/pages\/admin\.js['"]/);
    expect(mainSource).not.toMatch(/import\s*\{\s*PlatformAdminPage[\s\S]*\}\s*from\s*['"]\.\/pages\/platform-admin\.js['"]/);
    expect(mainSource).toContain("import('./pages/school-dashboard.js')");
    expect(mainSource).toContain("import('./pages/admin.js')");
    expect(mainSource).toContain("import('./pages/platform-admin.js')");
    expect(mainSource).toContain('renderLazyModuleFailure(navigationId)');
    expect(mainSource).toContain('renderLoginPage();');
    expect(mainSource).toContain('void loadWebsiteCMSSettings()');
    expect(mainSource).toContain('deferUntilIdle');
  });

  it('loads Super Admin section data only for sections that require it', () => {
    const mainSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'main.js'), 'utf8');
    const renderStart = mainSource.indexOf('async function renderAdminPage(');
    const renderEnd = mainSource.indexOf('\nfunction attachAdminHandlers()', renderStart);
    const renderSource = mainSource.slice(renderStart, renderEnd);

    expect(renderSource).toContain("['overview', 'schools', 'users'");
    expect(renderSource).toContain("['overview', 'schools', 'users'].includes(section)");
    expect(renderSource).toContain("['pricing', 'payments', 'subscriptions', 'features'].includes(section)");
    expect(renderSource).toContain("['overview', 'audit-logs'].includes(section)");
    expect(renderSource).toContain("['overview', 'settings', 'security', 'system-settings'].includes(section)");
    expect(renderSource).toContain('Promise.resolve(null)');
  });

  it('uses section-specific School Authority payloads and gates expensive rendering calculations', () => {
    const mainSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'main.js'), 'utf8');
    const dashboardSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'pages', 'school-dashboard.js'), 'utf8');
    const ensureStart = mainSource.indexOf('async function ensureSchoolAccessIsActive');
    const ensureEnd = mainSource.indexOf('\nconst TEACHER_ASSIGNABLE_CLASS_OPTIONS', ensureStart);
    const ensureSource = mainSource.slice(ensureStart, ensureEnd);

    expect(ensureSource).toContain("role === 'teacher'");
    expect(ensureSource).toContain(": normalizedSection === 'overview'");
    expect(ensureSource).toContain('fetchSchoolSummary(token, schoolId)');
    expect(ensureSource).toContain(": normalizedSection === 'admissions'");
    expect(ensureSource).toContain('fetchAdmissions(token, schoolId)');
    expect(dashboardSource).toContain("['attendance', 'overview'].includes(section)");
    expect(dashboardSource).toContain("['exams', 'reports', 'academic', 'overview'].includes(section)");
  });

  it('uses lazy section template builders and session-scoped rendering reuse', () => {
    const dashboardSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'pages', 'school-dashboard.js'), 'utf8');
    const mainSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'main.js'), 'utf8');

    expect(dashboardSource).toContain('teacherActivity: () => `');
    expect(dashboardSource).toContain('overview: () => `');
    expect(dashboardSource).toContain('settings: () => `');
    expect(dashboardSource).not.toContain('...sectionContent');
    expect(dashboardSource).toContain('const schoolDashboardSectionCache = new Map();');
    expect(dashboardSource).toContain("cacheEligible && schoolDashboardSectionCache.has(cacheScopeKey)");
    expect(dashboardSource).toContain('export function clearSchoolDashboardSectionCache()');
    expect(dashboardSource).toContain("addEventListener('globyedu-clear-protected-dashboard-cache'");
    expect(mainSource).toContain("dispatchEvent(new CustomEvent('globyedu-clear-protected-dashboard-cache')");
    expect(dashboardSource).toContain('SCHOOL_DASHBOARD_SECTION_CACHE_LIMIT = 32');
    expect(dashboardSource).toContain("!['profile', 'settings', 'notifications', 'messages', 'support', 'activity'].includes");
  });

  it('escapes authentication and provider error messages before inserting HTML', () => {
    const mainSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'main.js'), 'utf8');
    const adminSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'pages', 'admin.js'), 'utf8');
    const registerSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'pages', 'register-wizard.js'), 'utf8');

    expect(mainSource).toContain('${escapeHtml(data?.message || fallbackMessage)}');
    expect(mainSource).toContain('${escapeHtml(response.data?.message');
    expect(mainSource).toContain('${escapeHtml(error.message');
    expect(adminSource).toContain('status.textContent = `✗ Connection failed: ${error.message}`');
    expect(registerSource).toContain('messageSlot.textContent = result.data?.message');
  });

  it('invalidates stale route renders and clears authentication state on logout', () => {
    const mainSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'main.js'), 'utf8');
    const serviceWorkerSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'sw.js'), 'utf8');
    const appShellSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'components', 'app-shell.js'), 'utf8');
    const authApiSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'api', 'auth.js'), 'utf8');

    expect(mainSource).toContain('let routeGeneration = 0;');
    expect(mainSource).toContain('if (navigationId !== routeGeneration) return;');
    expect(mainSource).toContain("localStorage.removeItem('globyedu_accessToken');");
    expect(mainSource).toContain("localStorage.removeItem('globyedu_userRole');");
    expect(mainSource).toContain("profile.email = localStorage.getItem('globyedu_userEmail') || profile.email || '';");
    expect(serviceWorkerSource).toContain("const CACHE_NAME = 'globyedu-pwa-v17';");
    expect(serviceWorkerSource).toContain('/src/main.js?v=20261022-neutral-upload-copy');
    expect(serviceWorkerSource).toContain('/src/assets/images/ui/globyedu-icon-512.png');
    expect(serviceWorkerSource).not.toContain('20260923-pricing-fix');
    expect(serviceWorkerSource).toContain("if (/\\.(?:css|js)$/.test(requestUrl.pathname))");
    expect(appShellSource).toContain('data-account-menu-toggle');
    expect(appShellSource).toContain('data-app-action="profile"');
    expect(appShellSource).toContain('data-app-action="settings"');
    expect(appShellSource).toContain('data-app-action="logout"');
    expect(mainSource).toContain('await apiLogout(getAccessToken())');
    expect(mainSource).toContain("role === 'super_admin' ? '#/platform-admin' : '#/login'");
    expect(authApiSource).toContain("'/api/v1/auth/logout'");
    expect(appShellSource.match(/data-app-action="logout"/g)).toHaveLength(1);
    expect(mainSource).toContain("button.addEventListener('click', async () => {");
    expect(mainSource).not.toContain('workspace-profile-password');
    expect(mainSource).toContain('delete profile.password;');
  });

  it('serializes student profile uploads to the school record instead of only local storage', () => {
    const mainSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'main.js'), 'utf8');

    expect(mainSource).not.toContain("localStorage.setItem('globyedu_profilePhoto', uploadedPhoto.url);");
    expect(mainSource).toContain('updateSchoolEntity(token, schoolId, \'students\', studentId, {');
    expect(mainSource).toContain('profilePhoto: uploadedPhoto.url');
    expect(mainSource).toContain('profilePhotoPath: uploadedPhoto.path');
  });

  it('blocks protected cross-role and school/admin hash routes when a different authenticated role is active', () => {
    const mainSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'main.js'), 'utf8');

    expect(mainSource).toContain("const authenticatedRole = getUserRole();");
    expect(mainSource).toContain("if (authenticatedRole !== 'school_authority' && authenticatedRole !== 'school_head' && authenticatedRole !== 'super_admin' && !getPlatformAdminFlag())");
    expect(mainSource).toContain("if (role && authenticatedRole && authenticatedRole !== role)");
    expect(mainSource).toContain("location.hash = redirectPath;");
    expect(mainSource).toContain("location.hash = '#/role/student';");
  });

  it('returns each authenticated role to its matching dashboard', () => {
    const mainSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'main.js'), 'utf8');
    const routeStart = mainSource.indexOf('async function route() {');
    const routeEnd = mainSource.indexOf('\nfunction attachAdminHandlers()', routeStart);
    const routeSource = mainSource.slice(routeStart, routeEnd);

    expect(mainSource).toContain("if (platformAdmin || role === 'platform_admin' || role === 'super_admin') return '#/admin/overview';");
    expect(mainSource).toContain("if (role === 'school_authority' || role === 'school_head') return '#/school/overview';");
    expect(mainSource).toContain("role === 'school_authority' || role === 'school_head' ? 'school_authority'");
    expect(mainSource).toContain("authenticatedRole !== 'school_head'");
    expect(mainSource).toContain("school_head: '#/school/overview'");
    expect(mainSource).toContain('const roleFromResponse = role;');
    expect(mainSource).toContain("if (authenticatedRole !== 'super_admin' && !getPlatformAdminFlag())");
    expect(mainSource).toContain("if (role === 'teacher' || role === 'student') return `#/role/${role}`;");
    expect(mainSource).toContain("location.hash = getDashboardPathForRole(getUserRole(), getPlatformAdminFlag());");
    expect(mainSource).toContain("location.hash = getDashboardPathForRole(roleFromResponse, roleFromResponse === 'platform_admin');");
    expect(routeSource).toContain('location.pathname.replace');
    expect(routeSource).toContain("current === 'admin/login'");
    expect(routeSource).not.toContain('roleFromResponse');
  });

  it('shows trial expiry separately from operational suspension and provides support contact options', () => {
    const mainSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'marketing', 'src', 'main.js'), 'utf8');

    expect(mainSource).toContain("details.code === 'SUBSCRIPTION_EXPIRED'");
    expect(mainSource).toContain('This school trial or subscription has expired');
    expect(mainSource).toContain('mailto:support@globyedu.com');
    expect(mainSource).toContain('href="#/contact">Contact us</a>');
    expect(mainSource).toContain("renderSuspendedSchoolPage(event.detail || {});");
  });
});

describe('PWA branding', () => {
  it('uses shipped GlobyEdu icons in the manifest and document metadata', () => {
    const root = path.join(__dirname, '..', 'frontend', 'marketing');
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

    expect(manifest.name).toBe('GlobyEdu OS');
    expect(manifest.short_name).toBe('GlobyEdu');
    expect(manifest.icons.map((icon) => icon.sizes)).toEqual(['192x192', '512x512']);
    manifest.icons.forEach((icon) => {
      const iconPath = path.join(root, icon.src.slice(1));
      expect(fs.existsSync(iconPath)).toBe(true);
      expect(icon.type).toBe('image/png');
    });
    expect(html).toContain('rel="icon"');
    expect(html).toContain('rel="manifest" href="/manifest.json"');
    expect(html).toContain('rel="apple-touch-icon"');
    expect(html).toContain('apple-mobile-web-app-title" content="GlobyEdu OS"');
  });
});
