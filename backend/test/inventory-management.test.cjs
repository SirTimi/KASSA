const test = require('node:test');
const assert = require('node:assert/strict');
const { InventoryService } = require('../src/inventory/inventory.service');

const scope = { businessId: 'business-1', branchId: 'branch-1' };
const edit = { ...scope, name: ' New name ', sku: 'NEW', categoryId: 'category-1', sellingPrice: '125.50', lowStockThreshold: 5 };
const correction = { ...scope, expectedStock: 10, correctedStock: 7, reason: 'Physical recount' };

function fixture(options = {}) {
  const calls = { updates: [], movements: [], balanceUpdates: [], productReads: [], priceChanges: [] };
  const prisma = {
    businessMembership: { findUnique: async () => options.role === 'Outside' ? null : { branchId: scope.branchId, role: { name: options.role || 'Owner', permissions: ['Manage products & inventory'] } } },
    branch: { findFirst: async ({ where }) => where.id === scope.branchId && where.businessId === scope.businessId ? { id: scope.branchId } : null },
    category: { findFirst: async ({ where }) => where.id === 'category-1' && where.businessId === scope.businessId ? { id: 'category-1' } : null },
    product: {
      findFirst: async ({ where }) => {
        calls.productReads.push(where);
        return where.businessId === scope.businessId && where.id === 'product-1' && !(where.archivedAt === null && options.archivedAt) ? { id: 'product-1', lowStockThreshold: 5, archivedAt: options.archivedAt ?? null, sellingPrice: options.sellingPrice ?? '100.00', costPrice: options.costPrice ?? null } : null;
      },
      findMany: async ({ where }) => { calls.productReads.push(where); return []; },
      updateMany: async (args) => { calls.updates.push(args); if (options.duplicate) throw Object.assign(new Error('duplicate'), { code: 'P2002' }); return { count: 1 }; },
    },
    stockBalance: {
      findUnique: async () => options.missingBalance ? null : { quantity: options.quantity ?? 10 },
      updateMany: async (args) => { calls.balanceUpdates.push(args); return { count: options.race ? 0 : 1 }; },
      create: async (args) => { calls.balanceUpdates.push(args); return args.data; },
    },
    stockMovement: { create: async (args) => { calls.movements.push(args.data); } },
    productPriceChange: { create: async (args) => { calls.priceChanges.push(args.data); } },
  };
  prisma.$transaction = async (fn) => fn(prisma);
  return { service: new InventoryService(prisma), calls };
}

test('product edit preserves stock and scopes the update to the business', async () => {
  const { service, calls } = fixture();
  await service.updateProduct('owner', 'product-1', edit);
  assert.equal(calls.updates[0].where.businessId, scope.businessId);
  assert.equal(calls.updates[0].data.name, 'New name');
  assert.equal(calls.updates[0].data.sellingPrice, '125.50');
  assert.equal(calls.balanceUpdates.length, 0);
  assert.equal(calls.movements.length, 0);
  // The price moved from 100.00 to 125.50, so who changed it is recorded with both values.
  assert.equal(calls.priceChanges.length, 1);
  assert.equal(calls.priceChanges[0].changedById, 'owner');
  assert.equal(calls.priceChanges[0].oldSellingPrice, '100.00');
  assert.equal(calls.priceChanges[0].newSellingPrice, '125.50');
  // The update only applies if the price is still what was read, so the recorded "from" value is true.
  assert.equal(calls.updates[0].where.sellingPrice, '100.00');
});

test('an edit that leaves both prices alone records no price change', async () => {
  const { service, calls } = fixture({ sellingPrice: '125.5', costPrice: edit.costPrice ?? null });
  await service.updateProduct('owner', 'product-1', edit);
  assert.equal(calls.updates.length, 1);
  assert.equal(calls.priceChanges.length, 0);
});

test('rejects foreign category, foreign product and non-owner mutation', async () => {
  const { service, calls } = fixture();
  await assert.rejects(service.updateProduct('owner', 'product-1', { ...edit, categoryId: 'foreign' }), { status: 400 });
  await assert.rejects(service.updateProduct('owner', 'foreign', edit), { status: 404 });
  await assert.rejects(fixture({ role: 'Cashier' }).service.adjustStock('cashier', 'product-1', correction), { status: 403 });
  await assert.rejects(fixture({ role: 'Outside' }).service.archiveProduct('outside', 'product-1', { ...scope, archived: true }), { status: 403 });
  assert.equal(calls.updates.length, 0);
});

test('duplicate SKU or barcode returns conflict', async () => {
  await assert.rejects(fixture({ duplicate: true }).service.updateProduct('owner', 'product-1', edit), { status: 409 });
});

test('archive and restore change status without deleting inventory or history', async () => {
  const archived = fixture();
  await archived.service.archiveProduct('owner', 'product-1', { ...scope, archived: true });
  assert.ok(archived.calls.updates[0].data.archivedAt instanceof Date);
  assert.equal(archived.calls.balanceUpdates.length, 0);
  const restored = fixture({ archivedAt: new Date() });
  await restored.service.archiveProduct('owner', 'product-1', { ...scope, archived: false });
  assert.equal(restored.calls.updates[0].data.archivedAt, null);
  await assert.rejects(restored.service.adjustStock('owner', 'product-1', correction), { status: 404 });
});

test('active catalogue is default and archived products can be requested', async () => {
  const { service, calls } = fixture();
  await service.listProducts('owner', scope);
  await service.listProducts('owner', { ...scope, status: 'archived' });
  assert.equal(calls.productReads[0].archivedAt, null);
  assert.deepEqual(calls.productReads[1].archivedAt, { not: null });
});

test('stock correction records signed delta, branch, actor and reason', async () => {
  const { service, calls } = fixture();
  const result = await service.adjustStock('owner', 'product-1', correction);
  assert.equal(result.stock, 7);
  assert.equal(calls.balanceUpdates[0].where.quantity, 10);
  assert.deepEqual(calls.movements[0], { productId: 'product-1', branchId: scope.branchId, delta: -3, reason: 'ADJUSTMENT', note: 'Physical recount', reference: 'USER:owner', createdById: 'owner' });
});

test('stale quantity, concurrent change and blank reason reject without movement', async () => {
  for (const [options, input, status] of [
    [{ quantity: 9 }, correction, 409],
    [{ race: true }, correction, 409],
    [{}, { ...correction, reason: '   ' }, 400],
    [{}, { ...correction, correctedStock: -1 }, 400],
  ]) {
    const { service, calls } = fixture(options);
    await assert.rejects(service.adjustStock('owner', 'product-1', input), { status });
    assert.equal(calls.movements.length, 0);
  }
});

test('first correction in a branch creates stock and unchanged count creates no movement', async () => {
  const first = fixture({ missingBalance: true });
  await first.service.adjustStock('owner', 'product-1', { ...correction, expectedStock: 0, correctedStock: 3 });
  assert.equal(first.calls.balanceUpdates[0].data.quantity, 3);
  const unchanged = fixture();
  await unchanged.service.adjustStock('owner', 'product-1', { ...correction, correctedStock: 10 });
  assert.equal(unchanged.calls.balanceUpdates.length, 0);
  assert.equal(unchanged.calls.movements.length, 0);
});

test('profit uses recorded costs rather than current product costs', async () => {
  const { ReportsService } = require('../src/reports/reports.service');
  const savedFlag = process.env.KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED;
  process.env.KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED = 'false';
  try {
    // Profit is now worked out in one SQL query. It must read the cost recorded
    // on each sale line and must not join the product's current cost.
    let row = { gross: '12000', uncosted: '0', missingUnits: '0' };
    const prisma = {
      businessMembership: { findUnique: async () => ({ role: { name: 'Owner' }, branchId: scope.branchId }) },
      branch: { findFirst: async () => ({ id: scope.branchId }) },
      sale: { count: async () => 1 },
      expense: { aggregate: async () => ({ _sum: { amount: '20.00' } }) },
      $queryRaw: async (query) => {
        const text = query.sql ?? query.strings.join('?');
        assert.match(text, /"unitCostSnapshot"/);
        assert.doesNotMatch(text, /"Product"/);
        return [row];
      },
    };
    const report = await new ReportsService(prisma).profitToday('owner', scope.businessId, scope.branchId);
    assert.equal(report.estimatedGrossProfit, '120.00');
    assert.equal(report.missingCostUnits, 0);
    assert.equal(report.complete, true);
    assert.equal(report.expensesToday, '20.00');
    assert.equal(report.estimatedNetProfit, '100.00');
    // Items sold with no cost price no longer blank the figure: they are left
    // out of it and counted separately.
    row = { gross: '0', uncosted: '20000', missingUnits: '2' };
    const unknown = await new ReportsService(prisma).profitToday('owner', scope.businessId, scope.branchId);
    assert.equal(unknown.estimatedGrossProfit, '0.00');
    assert.equal(unknown.complete, false);
    assert.equal(unknown.missingCostUnits, 2);
    assert.equal(unknown.uncostedSales, '200.00');
  } finally {
    if (savedFlag === undefined) delete process.env.KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED;
    else process.env.KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED = savedFlag;
  }
});
