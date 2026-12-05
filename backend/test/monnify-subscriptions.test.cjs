const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { monnifyConfig, trustedMonnifyCheckout, verifyMonnifySignature, monnifyAmountKobo } = require('../src/subscription/monnify-gateway');
const { SubscriptionService } = require('../src/subscription/subscription.service');
const { businessEntitlement } = require('../src/subscription/subscription-access');
const { MonnifyWebhookController } = require('../src/subscription/monnify-webhook.controller');

const reference = 'KSB-12345678-1234-4234-8234-123456789012';
const txRef = 'MNFY|123|456';
const vars = ['MONNIFY_ENVIRONMENT', 'MONNIFY_API_KEY', 'MONNIFY_SECRET_KEY', 'MONNIFY_CONTRACT_CODE', 'KASSA_BILLING_LIVE_ENABLED', 'NODE_ENV', 'FRONTEND_URL'];
async function sandbox(fn) {
  const previous = Object.fromEntries(vars.map(k => [k, process.env[k]]));
  const oldFetch = global.fetch;
  Object.assign(process.env, { MONNIFY_ENVIRONMENT: 'sandbox', MONNIFY_API_KEY: 'MK_TEST_fixture', MONNIFY_SECRET_KEY: 'fixture-secret', MONNIFY_CONTRACT_CODE: 'fixture-contract', KASSA_BILLING_LIVE_ENABLED: 'false', NODE_ENV: 'test', FRONTEND_URL: 'https://kassa.example.com' });
  try { await fn(); } finally {
    global.fetch = oldFetch;
    for (const k of vars) { if (previous[k] === undefined) delete process.env[k]; else process.env[k] = previous[k]; }
  }
}
const reply = body => ({ ok: true, json: async () => ({ requestSuccessful: true, responseBody: body }) });
function fixture(options = {}) {
  let charge = options.charge === false ? null : { id: 'invoice', reference, businessId: 'business', planCode: 'starter_monthly', planName: 'Starter', amountKobo: 200000, durationDays: 30, status: 'PENDING', currency: 'NGN', gatewayDomain: 'test', gatewayProvider: 'MONNIFY', gatewayReference: txRef, createdAt: new Date(Date.now() - 1000), ...options.charge };
  const calls = { writes: 0, queries: [] };
  const prisma = {
    businessMembership: { findUnique: async () => ({ role: { name: options.staff ? 'Cashier' : 'Owner' } }) },
    user: { findUnique: async () => ({ email: 'owner@example.com', fullName: 'Owner' }) },
    subscriptionCharge: {
      findUnique: async () => charge,
      findFirst: async ({ where }) => {
        calls.queries.push(where);
        if (where.status === 'SUCCEEDED') return null;
        return charge;
      },
      create: async ({ data }) => { charge = { ...data, id: 'invoice', status: 'PENDING', currency: 'NGN', createdAt: new Date() }; return charge; },
      update: async ({ data }) => { charge = { ...charge, ...data }; return charge; },
      updateMany: async ({ where, data }) => { if (charge.status !== where.status) return { count: 0 }; calls.writes++; charge = { ...charge, ...data }; return { count: 1 }; },
    },
  };
  prisma.$transaction = async fn => fn(prisma);
  return { service: new SubscriptionService(prisma), calls, charge: () => charge };
}
function mockVerification(overrides = {}) {
  global.fetch = async url => url.endsWith('/auth/login') ? reply({ accessToken: 'token' }) :
    reply({ paymentReference: reference, transactionReference: txRef, currencyCode: 'NGN', paymentStatus: 'PAID', amountPaid: 2000, ...overrides });
}
test('gateway refuses live without opt-in and rejects cross-environment checkout URLs', async () => sandbox(async () => {
  assert.equal(monnifyConfig().domain, 'test');
  process.env.MONNIFY_ENVIRONMENT = 'live'; process.env.MONNIFY_API_KEY = 'MK_PROD_fixture';
  assert.throws(() => monnifyConfig(), { status: 503 });
  process.env.KASSA_BILLING_LIVE_ENABLED = 'true';
  assert.equal(monnifyConfig().domain, 'live');
  assert.equal(trustedMonnifyCheckout('https://sandbox.sdk.monnify.com/checkout/ref', 'live'), false);
  assert.equal(trustedMonnifyCheckout('https://sandbox.sdk.monnify.com.evil.example/checkout/ref', 'test'), false);
  assert.equal(monnifyAmountKobo('2000.05'), 200005);
  assert.equal(monnifyAmountKobo('2000.001'), null);
}));
test('initialize uses server plan price in naira, own contract and no merchant split', async () => sandbox(async () => {
  const f = fixture({ charge: false });
  global.fetch = async (url, opts) => {
    if (url.endsWith('/auth/login')) return reply({ accessToken: 'token' });
    const input = JSON.parse(opts.body);
    assert.equal(input.amount, 2000);
    assert.equal(input.contractCode, 'fixture-contract');
    assert.equal(input.currencyCode, 'NGN');
    assert.equal(input.incomeSplitConfig, undefined);
    assert.equal(input.redirectUrl, 'https://kassa.example.com/settings?billing=return');
    return reply({ paymentReference: input.paymentReference, transactionReference: txRef, checkoutUrl: 'https://sandbox.sdk.monnify.com/checkout/ref' });
  };
  const result = await f.service.initialize('owner', 'business', 'starter_monthly');
  assert.equal(result.environment, 'test');
  assert.equal(f.charge().gatewayProvider, 'MONNIFY');
  assert.equal(f.charge().gatewayReference, txRef);
}));
test('verified payment extends once; replay does not extend again', async () => sandbox(async () => {
  const f = fixture(); mockVerification();
  const first = await f.service.verifyReference(reference);
  const second = await f.service.verifyReference(reference);
  assert.equal(first.status, 'SUCCEEDED');
  assert.equal(first.expiresAt, second.expiresAt);
  assert.equal(f.calls.writes, 1);
  assert.equal(f.charge().providerTxnId, 'MONNIFY:test:' + txRef);
  assert.ok(f.calls.queries.some(q => q.status === 'SUCCEEDED' && q.gatewayDomain === 'test'));
}));
test('wrong amount, currency, invoice or provider transaction reference cannot activate', async () => sandbox(async () => {
  for (const overrides of [{ amountPaid: 1999 }, { currencyCode: 'USD' }, { paymentReference: 'unrelated' }, { transactionReference: 'MNFY|wrong' }]) {
    const f = fixture(); mockVerification(overrides);
    await assert.rejects(f.service.verifyReference(reference), { status: 409 });
    assert.equal(f.calls.writes, 0);
  }
}));
test('accepts documented legacy currency field and rejects inconsistent currency fields', async () => sandbox(async () => {
  const f = fixture(); mockVerification({ currencyCode: undefined, currency: 'NGN' });
  assert.equal((await f.service.verifyReference(reference)).status, 'SUCCEEDED');
  const bad = fixture(); mockVerification({ currency: 'USD' });
  await assert.rejects(bad.service.verifyReference(reference), { status: 409 });
  assert.equal(bad.calls.writes, 0);
}));
test('partial payments stay pending and cross-provider or environment records cannot activate', async () => sandbox(async () => {
  const f = fixture(); mockVerification({ paymentStatus: 'PARTIALLY_PAID', amountPaid: 1000 });
  assert.equal((await f.service.verifyReference(reference)).status, 'PARTIALLY_PAID');
  assert.equal(f.calls.writes, 0);
  await assert.rejects(fixture({ charge: { gatewayProvider: 'PAYSTACK' } }).service.verifyReference(reference), { status: 409 });
  await assert.rejects(fixture({ charge: { gatewayDomain: 'live' } }).service.verifyReference(reference), { status: 409 });
  await assert.rejects(fixture({ staff: true }).service.initialize('staff', 'business', 'starter_monthly'), { status: 403 });
}));
test('webhook HMAC uses exact raw bytes, unsigned sandbox only, live signature mandatory', async () => sandbox(async () => {
  const raw = Buffer.from('{"eventType":"SUCCESSFUL_TRANSACTION"}');
  const signature = createHmac('sha512', 'fixture-secret').update(raw).digest('hex');
  assert.equal(verifyMonnifySignature(raw, signature, 'fixture-secret'), true);
  assert.equal(verifyMonnifySignature(Buffer.from(raw.toString() + ' '), signature, 'fixture-secret'), false);
  let notified = 0;
  const controller = new MonnifyWebhookController({ monnifyNotification: async () => { notified++; return { received: true }; } });
  const body = { eventType: 'SUCCESSFUL_TRANSACTION', eventData: { paymentReference: reference, transactionReference: txRef } };
  await controller.webhook({ headers: {}, rawBody: raw, body });
  assert.equal(notified, 1);
  process.env.MONNIFY_ENVIRONMENT = 'live'; process.env.MONNIFY_API_KEY = 'MK_PROD_fixture'; process.env.KASSA_BILLING_LIVE_ENABLED = 'true';
  await assert.rejects(controller.webhook({ headers: {}, rawBody: raw, body }), { status: 401 });
  assert.equal(notified, 1);
}));
test('production entitlements exclude test charges even during sandbox checkout', async () => sandbox(async () => {
  process.env.NODE_ENV = 'production';
  const prisma = { subscriptionCharge: { findFirst: async ({ where }) => {
    assert.equal(where.gatewayDomain, 'live'); return null;
  } } };
  assert.equal((await businessEntitlement(prisma, 'business')).tier, 'free');
}));
