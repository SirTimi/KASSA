const test = require('node:test');
const assert = require('node:assert/strict');
const { SalesService } = require('../src/sales/sales.service');

const userId = 'cashier-1';
const dto = {
  businessId: 'business-1', branchId: 'branch-1', expectedUserId: userId,
  clientRequestId: '04f08568-31e2-4a20-83c1-a7ac905b0920',
  recordedAt: new Date(Date.now() - 20 * 86400000).toISOString(),
  cashReceived: true, items: [{ productId: 'product-1', quantity: 2, unitPrice: '100.00' }],
};
function fixture(options = {}) {
  let saved = options.saved ?? null, stock = options.stock ?? 10;
  const calls = { transactions: 0, creates: 0, movements: 0 };
  const prisma = {
    businessMembership: { findUnique: async () => options.denied ? null : { branchId: dto.branchId, role: { name: 'Cashier', permissions: ['Manage sales'] } } },
    branch: { findFirst: async () => ({ id: dto.branchId }) },
    sale: {
      findUnique: async () => saved,
      create: async ({ data }) => {
        calls.creates++;
        saved = { ...data, id: 'sale-1', currency: 'NGN', cashier: null, customer: null, customerId: null,
          items: data.items.create.map((item, i) => ({ ...item, id: 'item-' + i })),
          payments: [{ ...data.payments.create, id: 'payment-1' }] };
        return saved;
      },
    },
    product: { findMany: async ({ where }) => {
      // Archived products are read too, so a sale of one can be held for review.
      assert.equal(where.archivedAt, undefined);
      return [{ id: 'product-1', name: 'Product', sellingPrice: options.price ?? '100.00', costPrice: '50.00',
        archivedAt: options.archived ? new Date() : null }].filter(product => where.id.in.includes(product.id));
    } },
    stockBalance: {
      findMany: async ({ where }) => {
        assert.equal(where.branchId, dto.branchId);
        return [{ productId: 'product-1', quantity: stock }];
      },
      updateMany: async ({ where, data }) => {
        assert.equal(where.branchId, dto.branchId);
        if (stock < where.quantity.gte) return { count: 0 };
        stock -= data.quantity.decrement;
        return { count: 1 };
      },
    },
    paymentEvent: { findFirst: async ({ where }) => {
      const event = saved?.payments[0].events.create;
      return event && event.eventType === where.eventType ? { payload: event.payload, receivedAt: new Date() } : null;
    } },
    stockMovement: { createMany: async ({ data }) => {
      calls.movements += data.length;
      assert.equal(data[0].delta, -2);
      if (options.movementFailure) throw Error('injected failure');
    } },
  };
  prisma.$transaction = async (fn, config) => {
    calls.transactions++;
    assert.equal(config.isolationLevel, 'Serializable');
    if (calls.transactions <= (options.retryFailures ?? 0)) throw Object.assign(Error('serialization'), { code: 'P2034' });
    const prior = { saved, stock };
    try { return await fn(prisma); }
    catch (cause) { saved = prior.saved; stock = prior.stock; throw cause; }
  };
  return { service: new SalesService(prisma), calls, state: () => ({ saved, stock }) };
}
test('old collected sale synchronizes with original timestamp and recorded cost', async () => {
  const f = fixture();
  const result = await f.service.syncOfflineCash(userId, dto);
  assert.equal(result.status, 'PAID');
  assert.equal(result.createdAt, dto.recordedAt);
  assert.equal(result.total, '200.00');
  assert.equal(f.state().stock, 8);
  assert.equal(f.state().saved.items[0].unitCostSnapshot, '50.00');
  assert.equal(f.calls.movements, 1);
});
test('retry after lost response never deducts stock or creates a second sale', async () => {
  const f = fixture();
  const first = await f.service.syncOfflineCash(userId, dto);
  const second = await f.service.syncOfflineCash(userId, dto);
  assert.equal(first.reference, second.reference);
  assert.equal(f.calls.creates, 1);
  assert.equal(f.state().stock, 8);
});
test('same request ID with different timestamp or quantity is rejected', async () => {
  const f = fixture();
  await f.service.syncOfflineCash(userId, dto);
  await assert.rejects(f.service.syncOfflineCash(userId, { ...dto, recordedAt: new Date().toISOString() }), { status: 409 });
  await assert.rejects(f.service.syncOfflineCash(userId, { ...dto, items: [{ ...dto.items[0], quantity: 3 }] }), { status: 409 });
  assert.equal(f.state().stock, 8);
});
test('changed identity, unauthorized branch and future date do not create sales', async () => {
  await assert.rejects(fixture().service.syncOfflineCash('another-cashier', dto), { status: 409 });
  await assert.rejects(fixture({ denied: true }).service.syncOfflineCash(userId, dto), { status: 403 });
  const f = fixture();
  await assert.rejects(f.service.syncOfflineCash(userId, { ...dto, recordedAt: new Date(Date.now() + 3600000).toISOString() }), { status: 400 });
  assert.equal(f.calls.creates, 0);
});
test('a sale recorded more than 30 days ago is held for the owner, not booked', async () => {
  const f = fixture();
  const stale = { ...dto, recordedAt: new Date(Date.now() - 31 * 86400000).toISOString() };
  const held = await f.service.syncOfflineCash(userId, stale);
  assert.equal(held.status, 'NEEDS_REVIEW');
  assert.deepEqual(held.review.reasons.map(reason => reason.code), ['OFFLINE_SALE_TOO_OLD']);
  assert.equal(held.payments[0].status, 'PENDING');
  assert.equal(f.calls.creates, 1);
  assert.equal(f.calls.movements, 0);
  assert.equal(f.state().stock, 10);
});
test('price, archive and stock conflicts are held for review: saved, unpaid, no stock moved', async () => {
  for (const [options, code] of [
    [{ price: '120.00' }, 'OFFLINE_PRICE_CHANGED'], [{ archived: true }, 'OFFLINE_PRODUCT_UNAVAILABLE'],
    [{ stock: 1 }, 'OFFLINE_STOCK_CONFLICT'],
  ]) {
    const f = fixture(options);
    const held = await f.service.syncOfflineCash(userId, dto);
    assert.equal(held.status, 'NEEDS_REVIEW');
    assert.deepEqual(held.review.reasons.map(reason => reason.code), [code]);
    assert.equal(held.review.reasons[0].productId, 'product-1');
    // Held at the price the cashier collected, not the catalogue price.
    assert.equal(held.total, '200.00');
    assert.equal(held.items[0].unitPrice, '100.00');
    assert.equal(held.payments[0].status, 'PENDING');
    assert.equal(held.payments[0].confirmedAt, null);
    assert.equal(f.calls.creates, 1);
    assert.equal(f.calls.movements, 0);
    assert.equal(f.state().stock, options.stock ?? 10);
  }
});
test('several problems on one sale are all reported, and a retry returns the same held sale', async () => {
  const f = fixture({ price: '120.00', stock: 1 });
  const held = await f.service.syncOfflineCash(userId, dto);
  assert.deepEqual(held.review.reasons.map(reason => reason.code), ['OFFLINE_PRICE_CHANGED', 'OFFLINE_STOCK_CONFLICT']);
  const again = await f.service.syncOfflineCash(userId, dto);
  assert.equal(again.status, 'NEEDS_REVIEW');
  assert.equal(again.reference, held.reference);
  assert.equal(again.review.reasons.length, 2);
  assert.equal(f.calls.creates, 1);
  assert.equal(f.state().stock, 1);
});
test('an offline discount the cashier may not give is held instead of blocking the queue', async () => {
  const f = fixture();
  const held = await f.service.syncOfflineCash(userId, { ...dto, discountAmount: '50.00' });
  assert.equal(held.status, 'NEEDS_REVIEW');
  assert.deepEqual(held.review.reasons.map(reason => reason.code), ['DISCOUNT_NOT_PERMITTED']);
  assert.equal(held.total, '150.00');
  assert.equal(f.state().stock, 10);
});
test('a product from another business is refused outright', async () => {
  const f = fixture();
  const foreign = { ...dto, items: [{ productId: 'product-9', quantity: 1, unitPrice: '100.00' }] };
  await assert.rejects(f.service.syncOfflineCash(userId, foreign), e => e.status === 409 && e.getResponse().code === 'OFFLINE_PRODUCT_UNAVAILABLE');
  assert.equal(f.calls.creates, 0);
});
test('serialization retries succeed once and exhaustion is retryable', async () => {
  const f = fixture({ retryFailures: 2 });
  await f.service.syncOfflineCash(userId, dto);
  assert.equal(f.calls.transactions, 3);
  assert.equal(f.calls.creates, 1);
  const failed = fixture({ retryFailures: 3 });
  await assert.rejects(failed.service.syncOfflineCash(userId, dto), e => e.status === 409 && e.getResponse().code === 'OFFLINE_RETRY_LATER');
  assert.equal(failed.state().stock, 10);
});
test('stock movement failure rolls back stock and sale in transaction fixture', async () => {
  const f = fixture({ movementFailure: true });
  await assert.rejects(f.service.syncOfflineCash(userId, dto), /injected failure/);
  assert.equal(f.state().saved, null);
  assert.equal(f.state().stock, 10);
});
