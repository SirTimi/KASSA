const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { monnifyConfig, trustedMonnifyCheckout, verifyMonnifySignature, monnifyAmountKobo } = require('../src/subscription/monnify-gateway');
const { SubscriptionService } = require('../src/subscription/subscription.service');
const { businessEntitlement, subscriptionPeriod, tierRank } = require('../src/subscription/subscription-access');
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
  const calls = { writes: 0, queries: [], replaced: [], statuses: [] };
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
      findMany: async ({ where }) => { calls.queries.push(where); return options.running ?? []; },
      create: async ({ data }) => { charge = { ...data, id: 'invoice', status: 'PENDING', currency: 'NGN', createdAt: new Date() }; return charge; },
      update: async ({ data }) => { charge = { ...charge, ...data }; return charge; },
      updateMany: async ({ where, data }) => {
        // Writes aimed at another invoice (an older plan being ended) are recorded separately.
        if (where.id && where.id !== charge.id) { calls.replaced.push({ where, data }); return { count: 1 }; }
        if (charge.status !== where.status) return { count: 0 };
        calls.writes++; charge = { ...charge, ...data }; calls.statuses.push(charge.status); return { count: 1 };
      },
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

const DAY = 86400000;
const at = days => new Date(Date.UTC(2027, 0, 1) + days * DAY);
const paidPlan = (code, amountKobo, durationDays, startDay, endDay, id = code) =>
  ({ id, planCode: code, amountKobo, durationDays, periodStart: at(startDay), periodEnd: at(endDay) });

test('renewals and downgrades queue; an upgrade starts now and credits unused time', () => {
  assert.ok(tierRank('business_annual') > tierRank('starter_annual'));
  assert.equal(tierRank('monthly'), 0);
  const now = at(65);
  // Nothing running: starts when paid.
  let period = subscriptionPeriod({ planCode: 'starter_monthly', amountKobo: 200000, durationDays: 30 }, [], now);
  assert.equal(period.start.getTime(), now.getTime());
  assert.equal(period.end.getTime(), now.getTime() + 30 * DAY);
  // Renewal of the same tier queues after the current period.
  const starter = paidPlan('starter_annual', 1920000, 365, 0, 365);
  period = subscriptionPeriod({ planCode: 'starter_monthly', amountKobo: 200000, durationDays: 30 }, [starter], now);
  assert.equal(period.start.getTime(), at(365).getTime());
  assert.deepEqual(period.replaced, []);
  // Downgrade queues behind the higher plan.
  const business = paidPlan('business_monthly', 1000000, 30, 60, 90);
  period = subscriptionPeriod({ planCode: 'starter_monthly', amountKobo: 200000, durationDays: 30 }, [business], now);
  assert.equal(period.start.getTime(), at(90).getTime());
  // Upgrade: Starter annual with 300 of 365 days unused, to Business annual.
  // Unused value 1,920,000 x 300/365 buys 60 days at Business's daily price.
  period = subscriptionPeriod({ planCode: 'business_annual', amountKobo: 9600000, durationDays: 365 }, [starter], now);
  assert.equal(period.start.getTime(), now.getTime());
  assert.equal(Math.round((period.end.getTime() - now.getTime()) / DAY), 365 + 60);
  assert.deepEqual(period.replaced.map(item => item.id), ['starter_annual']);
  // A lower plan that was queued for later is credited in full; an ended one is ignored.
  const queued = paidPlan('starter_monthly', 200000, 30, 365, 395, 'queued');
  const ended = paidPlan('starter_monthly', 200000, 30, 0, 30, 'ended');
  period = subscriptionPeriod({ planCode: 'growth_monthly', amountKobo: 500000, durationDays: 30 }, [queued, ended], now);
  assert.equal(Math.round((period.end.getTime() - now.getTime()) / DAY), 30 + 12);
  assert.deepEqual(period.replaced.map(item => item.id), ['queued']);
});

test('a verified upgrade ends the lower plan at the moment of payment', async () => sandbox(async () => {
  const running = [paidPlan('starter_monthly', 200000, 30, 0, 100000, 'old-starter')];
  const f = fixture({ charge: { planCode: 'business_monthly', amountKobo: 1000000 }, running });
  mockVerification({ amountPaid: 10000 });
  const result = await f.service.verifyReference(reference);
  assert.equal(result.status, 'SUCCEEDED');
  assert.equal(f.calls.replaced.length, 1);
  assert.equal(f.calls.replaced[0].where.id, 'old-starter');
  assert.equal(f.calls.replaced[0].data.periodEnd.getTime(), f.charge().periodStart.getTime());
  assert.ok(f.charge().periodEnd.getTime() - f.charge().periodStart.getTime() > 30 * DAY);
}));

const checkout = 'https://sandbox.sdk.monnify.com/checkout/ref';
function mockGateway({ init = true, status = 'PENDING' } = {}) {
  const seen = { init: 0, query: 0 };
  global.fetch = async (url, opts) => {
    if (url.endsWith('/auth/login')) return reply({ accessToken: 'token' });
    if (url.includes('/transactions/query')) {
      seen.query++;
      return reply({ paymentReference: reference, transactionReference: txRef, currencyCode: 'NGN', paymentStatus: status, amountPaid: status === 'PAID' ? 2000 : 0 });
    }
    seen.init++;
    if (!init) return { ok: false, json: async () => ({ requestSuccessful: false }) };
    const input = JSON.parse(opts.body);
    return reply({ paymentReference: input.paymentReference, transactionReference: txRef, checkoutUrl: checkout });
  };
  return seen;
}

test('an invoice whose checkout never started no longer locks the business out', async () => sandbox(async () => {
  // Stranded: PENDING with no checkout link. Monnify is not asked about it.
  const f = fixture({ charge: { checkoutUrl: null, gatewayReference: null } });
  const seen = mockGateway();
  const result = await f.service.initialize('owner', 'business', 'starter_monthly');
  assert.equal(seen.query, 0);
  assert.deepEqual(f.calls.statuses, ['SUPERSEDED']);
  assert.equal(result.authorizationUrl, checkout);
  assert.notEqual(result.reference, reference);
  assert.equal(f.charge().status, 'PENDING');
}));

test('a failed checkout start releases its own invoice', async () => sandbox(async () => {
  const f = fixture({ charge: false });
  mockGateway({ init: false });
  await assert.rejects(f.service.initialize('owner', 'business', 'starter_monthly'), { status: 502 });
  assert.equal(f.charge().status, 'SUPERSEDED');
  mockGateway();
  assert.equal((await f.service.initialize('owner', 'business', 'starter_monthly')).authorizationUrl, checkout);
}));

test('switching plans replaces an unpaid invoice but never one that was paid', async () => sandbox(async () => {
  const open = { checkoutUrl: checkout, gatewayReference: txRef };
  // Same plan: the existing checkout is reused and nothing is created.
  let f = fixture({ charge: open }); let seen = mockGateway();
  assert.equal((await f.service.initialize('owner', 'business', 'starter_monthly')).reference, reference);
  assert.equal(seen.init, 0);
  // Different plan, old invoice unpaid: it is retired and a new checkout starts.
  f = fixture({ charge: open }); seen = mockGateway({ status: 'PENDING' });
  const switched = await f.service.initialize('owner', 'business', 'growth_monthly');
  assert.equal(seen.query, 1);
  assert.deepEqual(f.calls.statuses, ['SUPERSEDED']);
  assert.notEqual(switched.reference, reference);
  assert.equal(f.charge().planCode, 'growth_monthly');
  // Different plan, but the old invoice was in fact paid: activate it and stop.
  f = fixture({ charge: open }); seen = mockGateway({ status: 'PAID' });
  await assert.rejects(f.service.initialize('owner', 'business', 'growth_monthly'), { status: 409 });
  assert.equal(f.charge().status, 'SUCCEEDED');
  assert.equal(seen.init, 0);
  // Money partly received: needs a person, so nothing is replaced.
  f = fixture({ charge: open }); seen = mockGateway({ status: 'PARTIALLY_PAID' });
  await assert.rejects(f.service.initialize('owner', 'business', 'growth_monthly'), { status: 409 });
  assert.equal(f.charge().status, 'PENDING');
  assert.equal(seen.init, 0);
}));

test('a superseded invoice that is paid later still buys the subscription', async () => sandbox(async () => {
  const f = fixture({ charge: { status: 'SUPERSEDED' } }); mockVerification();
  const result = await f.service.verifyReference(reference);
  assert.equal(result.status, 'SUCCEEDED');
  assert.ok(f.charge().periodEnd > f.charge().periodStart);
  // Other closed states are never reopened.
  const closed = fixture({ charge: { status: 'FAILED' } }); mockVerification();
  assert.equal((await closed.service.verifyReference(reference)).status, 'FAILED');
  assert.equal(closed.calls.writes, 0);
}));

test('checkout started in the mobile app returns to the hand-back page, not the website settings', async () => sandbox(async () => {
  const f = fixture({ charge: false });
  let redirect = null;
  global.fetch = async (url, opts) => {
    if (url.endsWith('/auth/login')) return reply({ accessToken: 'token' });
    const input = JSON.parse(opts.body);
    redirect = input.redirectUrl;
    return reply({ paymentReference: input.paymentReference, transactionReference: txRef, checkoutUrl: 'https://sandbox.sdk.monnify.com/checkout/ref' });
  };
  await f.service.initialize('owner', 'business', 'starter_monthly', 'app');
  assert.equal(redirect, 'https://kassa.example.com/billing/app-return');
}));

test('every tier can be bought monthly, quarterly and annually at the catalogue price', async () => sandbox(async () => {
  // Naira prices from the approved catalogue: monthly, quarterly (10% off), annual (20% off).
  const catalogue = {
    starter: [2000, 5400, 19200], growth: [5000, 13500, 48000],
    business: [10000, 27000, 96000], enterprise: [18000, 48600, 172800],
  };
  const days = { monthly: 30, quarterly: 90, annual: 365 };
  for (const [tier, prices] of Object.entries(catalogue)) {
    for (const [index, cycle] of ['monthly', 'quarterly', 'annual'].entries()) {
      const f = fixture({ charge: false });
      let sent = null;
      global.fetch = async (url, opts) => {
        if (url.endsWith('/auth/login')) return reply({ accessToken: 'token' });
        sent = JSON.parse(opts.body);
        return reply({ paymentReference: sent.paymentReference, transactionReference: txRef, checkoutUrl: 'https://sandbox.sdk.monnify.com/checkout/ref' });
      };
      await f.service.initialize('owner', 'business', tier + '_' + cycle);
      assert.equal(sent.amount, prices[index], tier + ' ' + cycle);
      assert.equal(f.charge().amountKobo, prices[index] * 100, tier + ' ' + cycle);
      assert.equal(f.charge().durationDays, days[cycle], tier + ' ' + cycle);
      assert.equal(f.charge().planCode, tier + '_' + cycle);
    }
  }
}));
