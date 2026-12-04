const test = require('node:test');
const assert = require('node:assert/strict');
const { Storage } = require('@google-cloud/storage');

// Tests must never contact live cloud storage.
delete process.env.GCS_BUCKET_NAME;

const gcs = require('../src/expenses/gcs-receipts');
const { ExpensesService } = require('../src/expenses/expenses.service');

const scope = {
  businessId: '11111111-1111-4111-8111-111111111111',
  branchId: '22222222-2222-4222-8222-222222222222',
  amount: '1250.00',
  category: 'Utilities',
  description: 'Shop electricity',
  spentAt: '2026-11-20',
};

function fixture(role = 'Owner', receipt = {}) {
  const calls = { created: null, updated: null, listWhere: null, listSelect: null, aggregateWheres: [] };
  const prisma = {
    businessMembership: {
      findUnique: async () => role === 'Outside' ? null : { role: { name: role } },
    },
    branch: {
      findFirst: async ({ where }) => where.businessId === scope.businessId && where.id === scope.branchId ? { id: scope.branchId } : null,
    },
    expense: {
      create: async ({ data }) => { calls.created = data; return { id: 'expense-id' }; },
      findFirst: async ({ where }) => where.businessId === scope.businessId && where.id === 'expense-id' ? {
        id: 'expense-id',
        businessId: scope.businessId,
        receiptData: null,
        receiptName: null,
        receiptMime: null,
        receiptGcsObjectName: null,
        receiptCloudinaryAssetId: null,
        ...receipt,
      } : null,
      update: async ({ data }) => { calls.updated = data; return { id: 'expense-id' }; },
      findMany: async ({ where, select }) => {
        calls.listWhere = where;
        calls.listSelect = select;
        return [];
      },
      aggregate: async ({ where }) => {
        calls.aggregateWheres.push(where);
        return { _sum: { amount: null }, _count: 0 };
      },
      groupBy: async () => [],
    },
  };
  return { service: new ExpensesService(prisma), calls };
}

test('only owners can read and create business expenses', async () => {
  for (const role of ['Cashier', 'Manager', 'Outside']) {
    const { service } = fixture(role);
    await assert.rejects(service.list('user-id', scope.businessId), /Only business owners/);
    await assert.rejects(service.create('user-id', scope), /Only business owners/);
  }
});

test('expenses cannot be recorded in a branch outside the business', async () => {
  const { service } = fixture();
  await assert.rejects(
    service.create('user-id', { ...scope, branchId: '33333333-3333-4333-8333-333333333333' }),
    /Active branch not found/,
  );
});

test('valid expenses save a precise money string, category and date without changing stock', async () => {
  const { service, calls } = fixture();
  const created = await service.create('user-id', scope);

  assert.equal(created.id, 'expense-id');
  assert.equal(calls.created.amount, '1250.00');
  assert.equal(calls.created.category, 'Utilities');
  assert.equal(calls.created.description, 'Shop electricity');
  assert.equal(calls.created.spentAt.toISOString(), '2026-11-20T00:00:00.000Z');

  assert.deepEqual(Object.keys(calls.created).sort(), [
    'amount', 'branchId', 'businessId', 'category', 'createdById', 'description', 'spentAt',
  ].sort());
});

test('rejects malformed dates, empty descriptions and zero expenses', async () => {
  const { service } = fixture();

  await assert.rejects(service.create('user-id', { ...scope, amount: '0.00' }), /greater than zero/);
  await assert.rejects(service.create('user-id', { ...scope, description: '   ' }), /description is required/);
  await assert.rejects(service.create('user-id', { ...scope, spentAt: '2026-02-31' }), /valid expense date/);
});

test('expense list never selects private receipt bytes or storage identifiers', async () => {
  const { service, calls } = fixture();
  const list = await service.list('user-id', scope.businessId, scope.branchId);

  assert.equal(list.summary.count, 0);
  assert.equal(calls.listWhere.businessId, scope.businessId);
  assert.equal(calls.listWhere.branchId, scope.branchId);
  assert.equal(Object.prototype.hasOwnProperty.call(calls.listSelect, 'receiptData'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(calls.listSelect, 'receiptGcsObjectName'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(calls.listSelect, 'receiptCloudinaryAssetId'), false);
});

test('selected month compares with preceding calendar month within the same business and branch', async () => {
  const { service, calls } = fixture();
  const report = await service.list('user-id', scope.businessId, scope.branchId, '2026-01');

  assert.equal(report.summary.periodMonth, '2026-01');
  assert.equal(report.summary.previousPeriodTotal, '0.00');

  const previousWhere = calls.aggregateWheres.at(-1);

  assert.equal(previousWhere.businessId, scope.businessId);
  assert.equal(previousWhere.branchId, scope.branchId);
  assert.equal(previousWhere.spentAt.gte.toISOString(), '2025-12-01T00:00:00.000Z');
  assert.equal(previousWhere.spentAt.lt.toISOString(), '2026-01-01T00:00:00.000Z');

  const all = await service.list('user-id', scope.businessId, scope.branchId, 'all');

  assert.equal(all.summary.previousPeriodTotal, undefined);
});

test('receipt validation checks signature, size and owner permission', async (t) => {
  const { service, calls } = fixture();
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 1]);
  const objectName = `businesses/${scope.businessId}/expenses/expense-id/44444444-4444-4444-8444-444444444444.png`;

  const upload = t.mock.method(gcs, 'uploadPrivateExpenseReceipt', async (businessId, expenseId, bytes, mime) => {
    assert.equal(businessId, scope.businessId);
    assert.equal(expenseId, 'expense-id');
    assert.deepEqual(bytes, png);
    assert.equal(mime, 'image/png');
    return objectName;
  });

  await service.attachReceipt('user-id', scope.businessId, 'expense-id', {
    originalname: 'shop slip.png',
    mimetype: 'image/png',
    size: png.length,
    buffer: png,
  });

  assert.equal(calls.updated.receiptName, 'shop slip.png');
  assert.equal(calls.updated.receiptMime, 'image/png');
  assert.equal(calls.updated.receiptGcsObjectName, objectName);
  assert.equal(calls.updated.receiptData, null);
  assert.equal(calls.updated.receiptCloudinaryAssetId, null);

  await assert.rejects(service.attachReceipt('user-id', scope.businessId, 'expense-id', {
    originalname: 'fake.png',
    mimetype: 'image/png',
    size: 4,
    buffer: Buffer.from('evil'),
  }), /PDF, PNG, JPEG or WebP/);

  await assert.rejects(service.attachReceipt('user-id', scope.businessId, 'expense-id', {
    originalname: 'large.pdf',
    mimetype: 'application/pdf',
    size: 2 * 1024 * 1024 + 1,
    buffer: Buffer.from('%PDF-example'),
  }), /up to 2 MB/);

  const outsider = fixture('Outside');

  await assert.rejects(outsider.service.attachReceipt('user-id', scope.businessId, 'expense-id', {
    originalname: 'receipt.png',
    mimetype: 'image/png',
    size: png.length,
    buffer: png,
  }), /Only business owners/);

  assert.equal(upload.mock.callCount(), 1);
});

test('GCS receipt download is restricted to business owners', async (t) => {
  const objectName = `businesses/${scope.businessId}/expenses/expense-id/44444444-4444-4444-8444-444444444444.pdf`;
  const pdf = Buffer.from('%PDF-1.6 test');

  const receipt = {
    receiptName: 'expense.pdf',
    receiptMime: 'application/pdf',
    receiptGcsObjectName: objectName,
  };

  const download = t.mock.method(gcs, 'downloadPrivateExpenseReceipt', async (businessId, expenseId, name) => {
    assert.equal(businessId, scope.businessId);
    assert.equal(expenseId, 'expense-id');
    assert.equal(name, objectName);
    return pdf;
  });

  const { service } = fixture('Owner', receipt);
  const result = await service.receipt('user-id', scope.businessId, 'expense-id');

  assert.equal(result.name, 'expense.pdf');
  assert.equal(result.mime, 'application/pdf');
  assert.deepEqual(result.bytes, pdf);

  for (const role of ['Cashier', 'Manager', 'Outside']) {
    const outsider = fixture(role, receipt);
    await assert.rejects(outsider.service.receipt('user-id', scope.businessId, 'expense-id'), /Only business owners/);
  }

  assert.equal(download.mock.callCount(), 1);
});

test('GCS upload failure does not overwrite an existing expense receipt', async (t) => {
  t.mock.method(gcs, 'uploadPrivateExpenseReceipt', async () => {
    throw new Error('Receipt storage is temporarily unavailable.');
  });

  const { service, calls } = fixture('Owner', {
    receiptName: 'previous.pdf',
    receiptMime: 'application/pdf',
    receiptGcsObjectName: `businesses/${scope.businessId}/expenses/expense-id/44444444-4444-4444-8444-444444444444.pdf`,
  });

  const pdf = Buffer.from('%PDF-1.6 test');

  await assert.rejects(service.attachReceipt('user-id', scope.businessId, 'expense-id', {
    originalname: 'expense.pdf',
    mimetype: 'application/pdf',
    size: pdf.length,
    buffer: pdf,
  }), /temporarily unavailable/);

  assert.equal(calls.updated, null);
});

test('missing receipt returns not found', async () => {
  const { service } = fixture();

  await assert.rejects(service.receipt('user-id', scope.businessId, 'expense-id'), /No receipt is attached/);
});

test('receipt cannot be retrieved from another business', async (t) => {
  const { service } = fixture();
  const download = t.mock.method(gcs, 'downloadPrivateExpenseReceipt', async () => {
    throw new Error('Storage should not be contacted');
  });

  await assert.rejects(service.receipt('user-id', scope.branchId, 'expense-id'), /Expense not found/);

  assert.equal(download.mock.callCount(), 0);
});

test('GCS storage uses private scoped objects and prevents overwrites', async (t) => {
  const expenseId = '33333333-3333-4333-8333-333333333333';
  const pdf = Buffer.from('%PDF-1.6 test');
  let savedName;

  process.env.GCS_BUCKET_NAME = 'kassa-test-bucket';

  t.after(() => {
    delete process.env.GCS_BUCKET_NAME;
  });

  t.mock.method(Storage.prototype, 'bucket', (bucketName) => {
    assert.equal(bucketName, 'kassa-test-bucket');

    return {
      file: (objectName) => ({
        save: async (bytes, options) => {
          savedName = objectName;

          assert.deepEqual(bytes, pdf);
          assert.equal(options.resumable, false);
          assert.equal(options.validation, 'crc32c');
          assert.equal(options.metadata.contentType, 'application/pdf');
          assert.equal(options.metadata.cacheControl, 'private, no-store');
          assert.equal(options.preconditionOpts.ifGenerationMatch, 0);
        },
        getMetadata: async () => [{ size: String(pdf.length) }],
        download: async () => [pdf],
      }),
    };
  });

  const objectName = await gcs.uploadPrivateExpenseReceipt(scope.businessId, expenseId, pdf, 'application/pdf');

  assert.equal(objectName, savedName);
  assert.ok(objectName.startsWith(`businesses/${scope.businessId}/expenses/${expenseId}/`));
  assert.ok(objectName.endsWith('.pdf'));

  const bytes = await gcs.downloadPrivateExpenseReceipt(scope.businessId, expenseId, objectName);

  assert.deepEqual(bytes, pdf);

  await assert.rejects(gcs.downloadPrivateExpenseReceipt(scope.branchId, expenseId, objectName), /identifier is invalid/);
});

test('missing GCS configuration prevents uploads', async () => {
  delete process.env.GCS_BUCKET_NAME;

  await assert.rejects(gcs.uploadPrivateExpenseReceipt(scope.businessId, 'expense-id', Buffer.from('%PDF-test'), 'application/pdf'), /Receipt storage is not configured/);
});
