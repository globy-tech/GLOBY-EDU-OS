jest.mock('../../../config/prisma.client', () => ({
  __stub: false,
  tenant: { findUnique: jest.fn() },
  department: {},
  stream: {},
  subject: {},
  academicYear: {},
  term: {},
  semester: {},
  class: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    updateMany: jest.fn(),
  },
}));

jest.mock('../../../firebase.data', () => ({
  isFirebaseDataConfigured: jest.fn(() => false),
}));

jest.mock('../../../firebase.core', () => ({
  isFirebaseCoreMode: jest.fn(() => false),
  getMaintenanceMode: jest.fn().mockResolvedValue(false),
}));

const prisma = require('../../../config/prisma.client');
const schoolService = require('../school.service');

const OWN_TENANT_ID = 'tenant-own';
const OWN_SCHOOL_ID = 'school-own';
const OTHER_TENANT_ID = 'tenant-other';
const OTHER_SCHOOL_ID = 'school-other';

const authority = {
  userId: 'authority-own',
  roles: ['school_authority'],
  tenantId: OWN_SCHOOL_ID,
  schoolId: OWN_SCHOOL_ID,
  platformAdmin: false,
};

const superAdmin = {
  userId: 'platform-admin',
  roles: ['super_admin'],
  tenantId: null,
  schoolId: null,
  platformAdmin: true,
};

function createAcademicModel(initialRecord) {
  let record = initialRecord ? { ...initialRecord } : null;
  return {
    findFirst: jest.fn(async ({ where }) => (
      record &&
      record.id === where.id &&
      record.tenantId === where.tenantId
        ? { ...record }
        : null
    )),
    updateMany: jest.fn(async ({ where, data }) => {
      if (!record || record.id !== where.id || record.tenantId !== where.tenantId) return { count: 0 };
      record = { ...record, ...data };
      return { count: 1 };
    }),
    deleteMany: jest.fn(async ({ where }) => {
      if (!record || record.id !== where.id || record.tenantId !== where.tenantId) return { count: 0 };
      record = null;
      return { count: 1 };
    }),
  };
}

const entityConfigs = [
  ['departments', 'department'],
  ['streams', 'stream'],
  ['subjects', 'subject'],
  ['academic-years', 'academicYear'],
  ['terms', 'term'],
  ['semesters', 'semester'],
];

beforeEach(() => {
  jest.clearAllMocks();
  prisma.tenant.findUnique.mockImplementation(async ({ where }) => {
    if (where.schoolId === OWN_SCHOOL_ID) return {
      id: OWN_TENANT_ID,
      schoolId: OWN_SCHOOL_ID,
      name: 'Own School',
      status: 'active',
      schoolStatus: 'active',
      subscriptionStatus: 'active',
      users: [],
      classes: [{ id: 'class-own', tenantId: OWN_TENANT_ID, name: 'Class Own', status: 'active' }],
    };
    if (where.schoolId === OTHER_SCHOOL_ID) return {
      id: OTHER_TENANT_ID,
      schoolId: OTHER_SCHOOL_ID,
      name: 'Other School',
      status: 'active',
      schoolStatus: 'active',
      subscriptionStatus: 'active',
      users: [],
      classes: [],
    };
    return null;
  });

  for (const [, modelName] of entityConfigs) {
    prisma[modelName] = createAcademicModel({
      id: `${modelName}-own`,
      tenantId: OWN_TENANT_ID,
      name: `${modelName}-own`,
      status: 'active',
    });
  }
  prisma.class.findFirst.mockImplementation(async ({ where }) => (
    where.id === 'class-own' && where.tenantId === OWN_TENANT_ID
      ? { id: 'class-own', tenantId: OWN_TENANT_ID, name: 'Class Own', status: 'active' }
      : null
  ));
  prisma.class.findMany.mockResolvedValue([
    { id: 'class-own', tenantId: OWN_TENANT_ID, name: 'Class Own', status: 'active' },
  ]);
  prisma.class.updateMany.mockImplementation(async ({ where }) => (
    where.id === 'class-own' && where.tenantId === OWN_TENANT_ID ? { count: 1 } : { count: 0 }
  ));
});

describe('Prisma academic entity tenant isolation', () => {
  test.each(entityConfigs)('same-school %s update strips ownership fields', async (entityType, modelName) => {
    const model = prisma[modelName];
    model.findFirst.mockImplementationOnce(async () => ({
      id: `${modelName}-own`,
      tenantId: OWN_TENANT_ID,
      name: `${modelName}-own`,
      status: 'active',
    }));

    await schoolService.updateEntity(
      OWN_SCHOOL_ID,
      entityType,
      `${modelName}-own`,
      { name: 'Safe update', tenantId: OTHER_TENANT_ID, schoolId: OTHER_SCHOOL_ID },
      authority,
    );

    expect(model.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.not.objectContaining({ tenantId: expect.anything(), schoolId: expect.anything() }),
    }));
  });

  test.each(entityConfigs)('same-school %s update succeeds', async (entityType, modelName) => {
    const model = prisma[modelName];
    model.findFirst.mockImplementationOnce(async () => ({
      id: `${modelName}-own`,
      tenantId: OWN_TENANT_ID,
      name: `${modelName}-own`,
      status: 'active',
    }));

    const result = await schoolService.updateEntity(
      OWN_SCHOOL_ID,
      entityType,
      `${modelName}-own`,
      { name: 'Updated same-school name' },
      authority,
    );

    expect(result).toEqual(expect.objectContaining({
      id: `${modelName}-own`,
      tenantId: OWN_TENANT_ID,
      name: 'Updated same-school name',
    }));
    expect(model.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: `${modelName}-own`, tenantId: OWN_TENANT_ID }),
    }));
  });

  test.each(entityConfigs)('same-school %s archive succeeds', async (entityType, modelName) => {
    const model = prisma[modelName];
    model.findFirst
      .mockResolvedValueOnce({
        id: `${modelName}-own`,
        tenantId: OWN_TENANT_ID,
        name: `${modelName}-own`,
        status: 'active',
      })
      .mockResolvedValueOnce({
        id: `${modelName}-own`,
        tenantId: OWN_TENANT_ID,
        name: `${modelName}-own`,
        status: 'archived',
      });

    const result = await schoolService.deleteEntity(
      OWN_SCHOOL_ID,
      entityType,
      `${modelName}-own`,
      authority,
      { confirmation: `${modelName}-own` },
    );

    expect(result).toEqual(expect.objectContaining({ status: 'archived' }));
    expect(model.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: `${modelName}-own`, tenantId: OWN_TENANT_ID }),
      data: { status: 'archived' },
    }));
  });

  test.each(entityConfigs)('cross-school %s update is rejected', async (entityType, modelName) => {
    await expect(schoolService.updateEntity(
      OTHER_SCHOOL_ID,
      entityType,
      `${modelName}-own`,
      { name: 'Cross-school update' },
      authority,
    )).rejects.toThrow('Tenant mismatch');

    expect(prisma[modelName].updateMany).not.toHaveBeenCalled();
  });

  test.each(entityConfigs)('cross-school %s archive is rejected', async (entityType, modelName) => {
    await expect(schoolService.deleteEntity(
      OTHER_SCHOOL_ID,
      entityType,
      `${modelName}-own`,
      authority,
      { confirmation: `${modelName}-own` },
    )).rejects.toThrow('Tenant mismatch');

    expect(prisma[modelName].updateMany).not.toHaveBeenCalled();
  });

  test.each(entityConfigs)('missing %s entity is handled safely', async (entityType, modelName) => {
    prisma[modelName].findFirst.mockResolvedValueOnce(null);

    await expect(schoolService.updateEntity(
      OWN_SCHOOL_ID,
      entityType,
      'missing-record',
      { name: 'Missing update' },
      authority,
    )).rejects.toThrow('Entity not found');

    expect(prisma[modelName].updateMany).not.toHaveBeenCalled();
  });

  test.each(entityConfigs)('Super Admin retains platform-level %s update compatibility', async (entityType, modelName) => {
    prisma.tenant.findUnique.mockResolvedValueOnce({
      id: OTHER_TENANT_ID,
      schoolId: OTHER_SCHOOL_ID,
    });
    prisma[modelName] = createAcademicModel({
      id: `${modelName}-other`,
      tenantId: OTHER_TENANT_ID,
      name: `${modelName}-other`,
      status: 'active',
    });

    const result = await schoolService.updateEntity(
      OTHER_SCHOOL_ID,
      entityType,
      `${modelName}-other`,
      { name: 'Super Admin update' },
      superAdmin,
    );

    expect(result).toEqual(expect.objectContaining({
      id: `${modelName}-other`,
      tenantId: OTHER_TENANT_ID,
    }));
  });

  test('same-school class update succeeds', async () => {
    await expect(schoolService.updateEntity(
      OWN_SCHOOL_ID,
      'classes',
      'class-own',
      { name: 'Updated Class' },
      authority,
    )).resolves.toEqual(expect.objectContaining({ id: 'class-own' }));
  });

  test('cross-school class update is rejected', async () => {
    await expect(schoolService.updateEntity(
      OTHER_SCHOOL_ID,
      'classes',
      'class-own',
      { name: 'Unauthorized Class Update' },
      authority,
    )).rejects.toThrow('Tenant mismatch');
  });

  test('same-school class archive succeeds with tenant scope', async () => {
    const result = await schoolService.deleteEntity(
      OWN_SCHOOL_ID,
      'classes',
      'class-own',
      authority,
      { confirmation: 'class-own' },
    );

    expect(result).toEqual(expect.objectContaining({ id: 'class-own' }));
    expect(prisma.class.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'class-own', tenantId: OWN_TENANT_ID }),
    }));
  });

  test('cross-school class archive is rejected', async () => {
    await expect(schoolService.deleteEntity(
      OTHER_SCHOOL_ID,
      'classes',
      'class-own',
      authority,
      { confirmation: 'class-own' },
    )).rejects.toThrow('Tenant mismatch');

    expect(prisma.class.updateMany).not.toHaveBeenCalled();
  });
});
