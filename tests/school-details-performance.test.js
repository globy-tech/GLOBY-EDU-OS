const fs = require('fs');
const path = require('path');

describe('school details request optimization', () => {
  it('reuses the complete tenant loaded by authorization middleware', () => {
    const controllerSource = fs.readFileSync(
      path.join(__dirname, '..', 'backend', 'modules', 'school', 'school.controller.js'),
      'utf8',
    );
    const middlewareSource = fs.readFileSync(
      path.join(__dirname, '..', 'backend', 'modules', 'school', 'middleware', 'tenant.middleware.js'),
      'utf8',
    );

    expect(controllerSource).toContain('req.tenantComplete && req.tenant');
    expect(controllerSource).toContain('const school = req.tenantComplete && req.tenant');
    expect(middlewareSource.match(/req\.tenantComplete = true/g)).toHaveLength(2);
  });

  it('preserves the authority details and summary response contract', () => {
    const controllerSource = fs.readFileSync(
      path.join(__dirname, '..', 'backend', 'modules', 'school', 'school.controller.js'),
      'utf8',
    );

    expect(controllerSource).toContain("response = { status: 'ok', school: responseSchool }");
    expect(controllerSource).toContain("response.summary = await schoolService.getDashboardSummary(schoolId, school)");
  });

  it('does not add a global school-details cache', () => {
    const controllerSource = fs.readFileSync(
      path.join(__dirname, '..', 'backend', 'modules', 'school', 'school.controller.js'),
      'utf8',
    );
    const middlewareSource = fs.readFileSync(
      path.join(__dirname, '..', 'backend', 'modules', 'school', 'middleware', 'tenant.middleware.js'),
      'utf8',
    );

    expect(controllerSource).not.toMatch(/globalThis.*school|cache/);
    expect(middlewareSource).not.toMatch(/globalThis.*school|cache/);
  });

  it.each([
    ['school_authority', true],
    ['school_head', true],
    ['teacher', false],
    ['student', false],
  ])('reuses req.tenant for authorized %s requests', async (role, addsSummary) => {
    const schoolService = require('../backend/modules/school/school.service');
    const schoolRouter = require('../backend/modules/school/school.controller');
    const layer = schoolRouter.stack.find((entry) => entry.route?.path === '/:schoolId' && entry.route.methods.get);
    const handler = layer.route.stack[layer.route.stack.length - 1].handle;
    const school = {
      schoolId: 'GLB-QA-2026-TEST01',
      name: 'Globy Isolated QA School',
      status: 'active',
      schoolStatus: 'active',
      subscriptionStatus: 'trial',
    };
    const getSchoolSpy = jest.spyOn(schoolService, 'getSchoolBySchoolId').mockRejectedValue(new Error('Duplicate school load'));
    const summarySpy = jest.spyOn(schoolService, 'getDashboardSummary').mockResolvedValue({ studentCount: 32, teacherCount: 4 });
    jest.spyOn(schoolService, 'sanitizeSchoolResponse').mockImplementation((value) => value);
    jest.spyOn(schoolService, 'getTeacherSchoolView').mockImplementation((value) => value);
    jest.spyOn(schoolService, 'getStudentSchoolView').mockImplementation((value) => value);

    const res = {
      status: jest.fn(),
      json: jest.fn(),
    };
    res.status.mockReturnValue(res);
    res.json.mockReturnValue(res);
    await handler(
      {
        params: { schoolId: school.schoolId },
        user: { roles: [role], tenantId: school.schoolId },
        tenant: school,
        tenantComplete: true,
      },
      res,
    );

    expect(getSchoolSpy).not.toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      status: 'ok',
      school: expect.objectContaining({ schoolId: school.schoolId }),
      ...(addsSummary ? { summary: expect.any(Object) } : {}),
    }));
    expect(summarySpy).toHaveBeenCalledTimes(addsSummary ? 1 : 0);
    jest.restoreAllMocks();
  });
});
