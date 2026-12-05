const test = require('node:test');
const assert = require('node:assert/strict');
const { SalesService } = require('../src/sales/sales.service');

const userId = 'user-1';
const saleId = 'sale-1';
const input = { reason: 'Incorrect amount', description: 'Customer reports an incorrect amount.' };

function fixture(options = {}) {
  const sale = { id: saleId, reference: 'KSA-123', businessId: 'business-1', branchId: 'branch-1', cashierId: userId, status: options.status || 'PAID', subtotal: '100.00', discount: '0.00', total: '100.00', currency: 'NGN', createdAt: new Date(), cashier: null, customerId: null, customerNameSnapshot: null, customer: null, items: [], payments: [] };
  const calls = { disputes: [], messages: [], threads: [] };
  let existing = options.existing ?? null;
  const prisma = {
    businessMembership: { findUnique: async () => options.denied ? null : { branchId: 'branch-1', role: { name: options.role || 'Owner', permissions: options.permissions ?? [] } } },
    branch: { findFirst: async ({ where }) => where.businessId === sale.businessId && where.id === sale.branchId ? { id: sale.branchId } : null },
    sale: { findUnique: async ({ where }) => where.id === saleId ? sale : null },
    saleDispute: {
      findUnique: async ({ where }) => where.saleId === saleId ? existing : null,
      create: async ({ data }) => { if (existing) throw Object.assign(new Error('duplicate'), { code: 'P2002' }); calls.disputes.push(data); existing = { ...data, id: 'dispute-1', createdAt: new Date() }; return existing; },
    },
    supportThread: { upsert: async args => { calls.threads.push(args); return { id: 'thread-1' }; } },
    supportMessage: { create: async ({ data }) => { calls.messages.push(data); return data; } },
  };
  prisma.$transaction = async fn => fn(prisma);
  return { service: new SalesService(prisma), calls };
}

test('dispute persists real sale ID and opens a support message', async () => {
  const { service, calls } = fixture();
  const result = await service.submitDispute(userId, saleId, input);
  assert.equal(result.dispute.saleId, saleId);
  assert.equal(calls.disputes[0].requesterId, userId);
  assert.ok(calls.messages[0].body.includes('KSA-123'));
  assert.ok(calls.messages[0].body.includes('dispute-1'));
  assert.equal(calls.threads[0].update.status, 'OPEN');
  assert.equal((await service.getDispute(userId, saleId)).dispute.id, 'dispute-1');
});

test('duplicate retries return same dispute, conflicting submissions are rejected', async () => {
  const { service, calls } = fixture();
  const first = await service.submitDispute(userId, saleId, input);
  const retry = await service.submitDispute(userId, saleId, input);
  assert.equal(retry.dispute.id, first.dispute.id);
  await assert.rejects(service.submitDispute(userId, saleId, { ...input, description: 'Different report' }), { status: 409 });
  assert.equal(calls.messages.length, 1);
});

test('unauthorized users and sales-only staff cannot report transaction disputes', async () => {
  for (const options of [{ denied: true }, { role: 'Cashier', permissions: ['Manage sales'] }]) {
    const { service, calls } = fixture(options);
    await assert.rejects(service.submitDispute(userId, saleId, input), { status: 403 });
    assert.equal(calls.disputes.length, 0);
  }
});

test('invalid reason, blank description, nonexistent sale and draft are rejected', async () => {
  const { service, calls } = fixture();
  await assert.rejects(service.submitDispute(userId, saleId, { ...input, reason: 'fake' }), { status: 400 });
  await assert.rejects(service.submitDispute(userId, saleId, { ...input, description: '   ' }), { status: 400 });
  await assert.rejects(service.submitDispute(userId, 'missing', input), { status: 404 });
  await assert.rejects(fixture({ status: 'DRAFT' }).service.submitDispute(userId, saleId, input), { status: 400 });
  assert.equal(calls.disputes.length, 0);
});
