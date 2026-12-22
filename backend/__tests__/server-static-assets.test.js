const fs = require('fs');
const path = require('path');
jest.mock('dotenv', () => ({ config: jest.fn() }));
const dotenv = require('dotenv');
const { app, resolveFrontendPaths } = require('../server');

describe('frontend asset selection', () => {
  test('loads the backend-local .env file for normal startup', () => {
    expect(dotenv.config).toHaveBeenCalledWith({ path: path.join(__dirname, '..', '.env') });
  });

  test('serves current source assets in local development despite an existing production build', () => {
    const rootPath = path.resolve(__dirname, '../..');

    expect(resolveFrontendPaths(rootPath, false, false)).toEqual({
      frontendPath: path.join(rootPath, 'frontend'),
      marketingPath: path.join(rootPath, 'frontend', 'marketing'),
    });
  });

  test('keeps isolated QA on source assets even if a production build exists', () => {
    const rootPath = path.resolve(__dirname, '../..');

    expect(resolveFrontendPaths(rootPath, true, true)).toEqual({
      frontendPath: path.join(rootPath, 'frontend'),
      marketingPath: path.join(rootPath, 'frontend', 'marketing'),
    });
  });

  test('keeps production build selection unchanged', () => {
    const rootPath = path.resolve(__dirname, '../..');
    const distFrontendPath = path.join(rootPath, 'dist', 'frontend');
    const distMarketingPath = path.join(distFrontendPath, 'marketing');

    expect(resolveFrontendPaths(rootPath, false, true)).toEqual(
      fs.existsSync(distFrontendPath)
        ? {
          frontendPath: distFrontendPath,
          marketingPath: fs.existsSync(distMarketingPath)
            ? distMarketingPath
            : path.join(rootPath, 'frontend', 'marketing'),
        }
        : {
          frontendPath: path.join(rootPath, 'frontend'),
          marketingPath: path.join(rootPath, 'frontend', 'marketing'),
        },
    );
  });
});

async function request(baseUrl, pathname, options = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, { method: 'HEAD', headers: { connection: 'close' }, ...options });
  await response.body?.cancel();
  return { status: response.status, headers: Object.fromEntries(response.headers) };
}

describe('production static asset caching', () => {
  let server;
  let baseUrl;

  beforeAll(async () => {
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const address = server.address();
    baseUrl = `http://127.0.0.1:${address.port}`;
  }, 30000);

  test('serves Firebase web configuration from backend runtime variables only', async () => {
    const keys = [
      'FIREBASE_API_KEY',
      'FIREBASE_AUTH_DOMAIN',
      'FIREBASE_PROJECT_ID',
      'FIREBASE_APP_ID',
      'FIREBASE_STORAGE_BUCKET',
      'FIREBASE_MESSAGING_SENDER_ID',
    ];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    const config = {
      FIREBASE_API_KEY: 'test-public-api-key',
      FIREBASE_AUTH_DOMAIN: 'test-public-project.firebaseapp.com',
      FIREBASE_PROJECT_ID: 'test-public-project',
      FIREBASE_APP_ID: 'test-public-app-id',
      FIREBASE_STORAGE_BUCKET: 'test-public-project.appspot.com',
      FIREBASE_MESSAGING_SENDER_ID: '1234567890',
    };
    Object.assign(process.env, config);

    try {
      const response = await fetch(`${baseUrl}/config/firebase.js`);
      const body = await response.text();

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toMatch(/javascript/i);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(body).toBe(`globalThis.__GLOBYEDU_FIREBASE_CONFIG__ = ${JSON.stringify({
        apiKey: config.FIREBASE_API_KEY,
        authDomain: config.FIREBASE_AUTH_DOMAIN,
        projectId: config.FIREBASE_PROJECT_ID,
        appId: config.FIREBASE_APP_ID,
        storageBucket: config.FIREBASE_STORAGE_BUCKET,
        messagingSenderId: config.FIREBASE_MESSAGING_SENDER_ID,
      })};`);
    } finally {
      for (const key of keys) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
  });

  test('returns empty Firebase config when isolated QA has cleared external configuration', async () => {
    const keys = [
      'FIREBASE_API_KEY',
      'FIREBASE_AUTH_DOMAIN',
      'FIREBASE_PROJECT_ID',
      'FIREBASE_APP_ID',
      'FIREBASE_STORAGE_BUCKET',
      'FIREBASE_MESSAGING_SENDER_ID',
    ];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    keys.forEach((key) => { process.env[key] = ''; });

    try {
      const response = await fetch(`${baseUrl}/config/firebase.js`);
      const body = await response.text();

      expect(response.status).toBe(200);
      expect(body).toBe(`globalThis.__GLOBYEDU_FIREBASE_CONFIG__ = ${JSON.stringify({
        apiKey: '',
        authDomain: '',
        projectId: '',
        appId: '',
        storageBucket: '',
        messagingSenderId: '',
      })};`);
    } finally {
      for (const key of keys) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
  });

  afterAll(async () => {
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    }
  });

  test('serves local frontend source and service worker assets without stale-cache headers', async () => {
    const [rootIndex, mainJs, legacyMainJs, swJs, manifest, favicon, touchIcon, pwaIcon, heroImage, missingAsset] = await Promise.all([
      request(baseUrl, '/'),
      request(baseUrl, '/marketing/src/main.js'),
      request(baseUrl, '/src/main.js'),
      request(baseUrl, '/marketing/sw.js'),
      request(baseUrl, '/marketing/manifest.json'),
      request(baseUrl, '/src/assets/images/ui/globyedu-favicon-32.png'),
      request(baseUrl, '/src/assets/images/ui/globyedu-touch-180.png'),
      request(baseUrl, '/src/assets/images/ui/globyedu-icon-192.png'),
      request(baseUrl, '/src/assets/images/homepage/homepage-students-classroom.jpg'),
      request(baseUrl, '/main.js'),
    ]);
    expect(rootIndex.status).toBe(200);
    expect(rootIndex.headers['cache-control']).toMatch(/no-store|must-revalidate/i);

    expect(mainJs.status).toBe(200);
    expect(mainJs.headers['content-type']).toMatch(/javascript/i);
    expect(mainJs.headers['cache-control']).toMatch(/no-store|must-revalidate/i);

    expect(legacyMainJs.status).toBe(404);

    expect(swJs.status).toBe(200);
    expect(swJs.headers['content-type']).toMatch(/javascript/i);
    expect(swJs.headers['cache-control']).toMatch(/no-store|must-revalidate/i);

    expect(manifest.status).toBe(200);
    expect(manifest.headers['content-type']).toMatch(/json/i);
    [favicon, touchIcon, pwaIcon].forEach((icon) => {
      expect(icon.status).toBe(200);
      expect(icon.headers['content-type']).toMatch(/image\/png/i);
    });

    expect(heroImage.status).toBe(200);
    expect(heroImage.headers['content-type']).toMatch(/image\//i);

    expect(missingAsset.status).toBe(404);
  });

  test('serves crawler-visible social metadata and a public preview image', async () => {
    const htmlResponse = await fetch(`${baseUrl}/`);
    const html = await htmlResponse.text();
    const imageResponse = await fetch(`${baseUrl}/src/assets/images/branding/globyedu-social-preview.png`);
    const image = Buffer.from(await imageResponse.arrayBuffer());

    expect(htmlResponse.status).toBe(200);
    expect(html).toContain('<title>GlobyEdu OS | Modern School SaaS</title>');
    expect(html).toContain('content="GlobyEdu OS is the premium SaaS platform for modern schools, combining management, AI tutoring, attendance, finance, and analytics."');
    expect(html).toContain('<meta name="apple-mobile-web-app-capable" content="yes" />');
    expect(html).toContain('<meta name="mobile-web-app-capable" content="yes" />');
    expect(html).toContain('<meta property="og:title" content="GlobyEdu OS — The Operating System for Modern Schools" />');
    expect(html).toContain('<meta property="og:description" content="GlobyEdu OS brings school administration, teaching workflows, communication, and reporting together in one platform for modern schools." />');
    expect(html).toContain('<meta property="og:type" content="website" />');
    expect(html).toContain('<meta property="og:url" content="https://globyedu.com/" />');
    expect(html).toContain('<meta property="og:image" content="https://globyedu.com/src/assets/images/branding/globyedu-social-preview.png" />');
    expect(html).toContain('<meta property="og:image:width" content="1200" />');
    expect(html).toContain('<meta property="og:image:height" content="630" />');
    expect(html).toContain('<meta property="og:site_name" content="GlobyEdu OS" />');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(html).toContain('<meta name="twitter:title" content="GlobyEdu OS — The Operating System for Modern Schools" />');
    expect(html).toContain('<meta name="twitter:description" content="GlobyEdu OS brings school administration, teaching workflows, communication, and reporting together in one platform for modern schools." />');
    expect(html).toContain('<meta name="twitter:image" content="https://globyedu.com/src/assets/images/branding/globyedu-social-preview.png" />');

    expect(imageResponse.status).toBe(200);
    expect(imageResponse.headers.get('content-type')).toMatch(/image\/png/i);
    expect(image.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(image.readUInt32BE(16)).toBe(1200);
    expect(image.readUInt32BE(20)).toBe(630);
  });

  test('redirects direct admin routes to root hash routes', async () => {
    const [adminLogin, adminDashboard] = await Promise.all([
      request(baseUrl, '/admin/login', { redirect: 'manual' }),
      request(baseUrl, '/admin/schools', { redirect: 'manual' }),
    ]);

    expect(adminLogin.status).toBe(302);
    expect(adminLogin.headers.location).toBe('/#/platform-admin');
    expect(adminDashboard.status).toBe(302);
    expect(adminDashboard.headers.location).toBe('/#/admin/schools');
  });

  test('sets browser security headers on API responses', async () => {
    const response = await fetch(`${baseUrl}/api/v1/health`);
    await response.body?.cancel();

    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('x-frame-options')).toBe('DENY');
    expect(response.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(response.headers.get('permissions-policy')).toContain('camera=(self)');
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });

  test('production request logs include safe metadata but redact query and credential values', async () => {
    const originalNodeEnv = process.env.NODE_ENV;
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    process.env.NODE_ENV = 'production';

    try {
      const response = await fetch(`${baseUrl}/api/v1/health?access_token=query-token-marker&password=query-password-marker`, {
        headers: {
          Authorization: 'Bearer authorization-header-marker',
          Cookie: 'session=cookie-secret-marker',
        },
      });
      await response.body?.cancel();

      expect(response.status).toBe(200);
      expect(log).toHaveBeenCalledTimes(1);
      const entry = log.mock.calls[0][0];
      expect(entry).toContain('GET /api/v1/health 200');
      expect(entry).toMatch(/\d+\.\dms$/);
      expect(entry).not.toContain('query-token-marker');
      expect(entry).not.toContain('query-password-marker');
      expect(entry).not.toContain('authorization-header-marker');
      expect(entry).not.toContain('cookie-secret-marker');
    } finally {
      log.mockRestore();
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
    }
  });
});
