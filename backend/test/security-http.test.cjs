// Real HTTP and PostgreSQL tests. Never run against production or a developer database.
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes, createHash } = require('node:crypto');

const url = new URL(process.env.KASSA_SECURITY_TEST_DATABASE_URL || 'http://invalid');
if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    url.pathname !== '/kassa_security_test' || !url.port ||
    (url.searchParams.get('schema') || 'public') !== 'public') {
  throw new Error('Set KASSA_SECURITY_TEST_DATABASE_URL to a dedicated loopback PostgreSQL database named kassa_security_test. Apply migrations there first.');
}
process.env.DATABASE_URL = url.toString();
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED = 'false';
process.env.KASSA_BILLING_LIVE_ENABLED = 'false';
process.env.KASSA_EMAIL_VERIFICATION_ENABLED = 'false';
process.env.MONNIFY_ENVIRONMENT = 'sandbox';
for (const key of ['MONNIFY_API_KEY', 'MONNIFY_SECRET_KEY', 'MONNIFY_CONTRACT_CODE', 'PAYSTACK_SECRET_KEY', 'PAYSTACK_WEBHOOK_SECRET', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM', 'GCS_BUCKET_NAME']) process.env[key] = '';

require('reflect-metadata');
const { NestFactory } = require('@nestjs/core');
const { ValidationPipe } = require('@nestjs/common');
const { JwtService } = require('@nestjs/jwt');
const { AppModule } = require('../src/app.module');
const { PrismaService } = require('../src/prisma/prisma.service');

let app, prisma, origin, a, b, staff, businessA, businessB, branchA, otherBranch, branchB, productB, customerB, saleB, expenseB, roleB;
const password = 'Fixture-password-123!';
const suffix = randomUUID();
const qs = scope => '?' + new URLSearchParams(scope).toString();
const scopeA = () => ({ businessId: businessA.id, branchId: branchA.id });
const scopeB = () => ({ businessId: businessB.id, branchId: branchB.id });
// Admin panel sessions by access token: requests made with that token also carry the two-step session.
const adminSessions = new Map();
/** Marks the admin as having set up two-step sign-in and entered a code, as the setup screen would. Returns the access token. */
async function passTwoStep(userId, token) {
  const { randomBytes, createHash } = require('node:crypto');
  const session = randomBytes(32).toString('base64url');
  await prisma.user.update({ where: { id: userId }, data: { adminTotpEnrolledAt: new Date() } });
  await prisma.adminSession.create({ data: { userId, tokenHash: createHash('sha256').update(session).digest('hex'), expiresAt: new Date(Date.now() + 3600000) } });
  adminSessions.set(token, session);
  return token;
}
async function request(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(origin + '/api/v1' + path, {
    method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(adminSessions.has(token) ? { 'x-kassa-admin-session': adminSessions.get(token) } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}
async function expectStatus(path, options, status) {
  const result = await request(path, options);
  assert.equal(result.status, status, options.method + ' ' + path + ' returned unexpected HTTP status');
  return result.data;
}
const post = (path, token, body, status = 201) => expectStatus(path, { method: 'POST', token, body }, status);
const get = (path, token, status = 200) => expectStatus(path, { method: 'GET', token }, status);

before(async () => {
  app = await NestFactory.create(AppModule, { rawBody: true, logger: process.env.TEST_LOG ? ['error'] : false, abortOnError: false });
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  prisma = app.get(PrismaService);
  // Unique fixtures; no truncation, destructive cleanup or use of production credentials.
  const register = name => post('/auth/register', null, { email: name + '-' + suffix + '@example.com', fullName: name, password });
  a = await register('owner-a');
  b = await register('owner-b');
  staff = await register('cashier');
  businessA = await post('/businesses/onboarding', a.accessToken, { businessName: 'Test A ' + suffix, branches: [{ name: 'Main' }, { name: 'Other' }] });
  businessB = await post('/businesses/onboarding', b.accessToken, { businessName: 'Test B ' + suffix, branches: [{ name: 'Main' }] });
  branchA = businessA.branches.find(x => x.name === 'Main');
  otherBranch = businessA.branches.find(x => x.name === 'Other');
  branchB = businessB.branches[0];
  const roleA = await prisma.businessRole.create({ data: { businessId: businessA.id, name: 'Security test cashier', permissions: ['Manage sales'] } });
  roleB = await prisma.businessRole.create({ data: { businessId: businessB.id, name: 'Security test cashier', permissions: ['Manage sales'] } });
  await prisma.businessMembership.create({ data: { businessId: businessA.id, userId: staff.user.id, roleId: roleA.id, branchId: branchA.id } });
  const category = await post('/inventory/categories', b.accessToken, { businessId: businessB.id, name: 'Test category' });
  productB = await post('/inventory/products', b.accessToken, { ...scopeB(), categoryId: category.id, name: 'Private product', sku: 'TEST-1', sellingPrice: '100.00', costPrice: '60.00', currentStock: 10, lowStockThreshold: 1 });
  customerB = await post('/customers', b.accessToken, { businessId: businessB.id, fullName: 'Private customer', phone: '08012345678' });
  saleB = await post('/sales', b.accessToken, { ...scopeB(), clientRequestId: randomUUID(), channel: 'CASH', items: [{ productId: productB.id, quantity: 1 }] });
  expenseB = await post('/expenses', b.accessToken, { ...scopeB(), amount: '100.00', category: 'Rent', description: 'Test expense', spentAt: new Date().toISOString().slice(0, 10) });
}, { timeout: 90000 });
after(async () => { if (app) await app.close(); });

test('HTTP guard denies anonymous, forged, expired, wrong-scope and wrong-audience tokens', async () => {
  await get('/auth/me', null, 401);
  await get('/auth/me', 'invalid.jwt.token', 401);
  const jwt = new JwtService({ secret: process.env.JWT_SECRET });
  const claims = { sub: a.user.id, scope: 'access', ver: 0, iss: 'kassa-api', aud: 'kassa-web' };
  for (const [payload, options] of [
    [claims, { expiresIn: -1 }],
    [{ ...claims, scope: 'refresh' }, { expiresIn: 60 }],
    [{ ...claims, aud: 'other-service' }, { expiresIn: 60 }],
    [{ ...claims, iss: 'other-issuer' }, { expiresIn: 60 }],
  ]) await get('/auth/me', jwt.sign(payload, options), 401);
  const me = await get('/auth/me', a.accessToken);
  assert.equal(me.id, a.user.id);
  for (const secret of ['passwordHash', 'resetTokenHash', 'authVersion', 'isPlatformAdmin']) assert.equal(Object.hasOwn(me, secret), false);
});

test('registration rejects privilege injection and wrong password returns 401', async () => {
  await post('/auth/register', null, { email: 'injected-' + suffix + '@example.com', fullName: 'Injected', password, isPlatformAdmin: true }, 400);
  await post('/auth/login', null, { email: a.user.email, password: 'incorrect-password' }, 401);
  assert.equal(await prisma.user.count({ where: { email: 'injected-' + suffix + '@example.com' } }), 0);
});

test('business membership lists and owner-only settings isolate two tenants', async () => {
  const list = await get('/businesses/mine', a.accessToken);
  assert.deepEqual(list.map(x => x.id), [businessA.id]);
  const staffList = await get('/businesses/mine', staff.accessToken);
  assert.deepEqual(staffList.map(x => x.id), [businessA.id]);
  assert.deepEqual(staffList[0].branches.map(x => x.id), [branchA.id]);
  await get('/businesses/' + businessB.id + '/settings', a.accessToken, 403);
  await get('/businesses/' + businessB.id + '/receiving-accounts', a.accessToken, 403);
  await post('/businesses/' + businessB.id + '/export', a.accessToken, { sections: ['transactions'] }, 403);
});

test('inventory and checkout deny foreign business/branch and cashier cost access', async () => {
  await get('/inventory/products' + qs(scopeB()), a.accessToken, 403);
  await get('/sales/catalog' + qs(scopeB()), staff.accessToken, 403);
  await get('/sales/catalog' + qs({ businessId: businessA.id, branchId: branchB.id }), a.accessToken, 404);
  await get('/sales/catalog' + qs({ businessId: businessA.id, branchId: otherBranch.id }), staff.accessToken, 403);
  await get('/inventory/products' + qs(scopeA()), staff.accessToken, 403);
  await get('/reports/profit-today' + qs(scopeA()), staff.accessToken, 403);
  await expectStatus('/inventory/products/' + productB.id + '/archive', { method: 'PATCH', token: a.accessToken, body: { ...scopeA(), archived: true } }, 404);
  assert.equal((await prisma.product.findUnique({ where: { id: productB.id } })).archivedAt, null);
});

test('foreign customer IDs, sale IDs and expense receipt IDs cannot be read or mutated', async () => {
  await get('/customers/' + customerB.id + qs({ businessId: businessA.id }), a.accessToken, 404);
  await expectStatus('/customers/' + customerB.id, { method: 'PATCH', token: a.accessToken, body: { businessId: businessA.id, fullName: 'Unauthorized' } }, 404);
  await get('/sales/' + saleB.id, a.accessToken, 403);
  await post('/sales/' + saleB.id + '/confirm-cash', a.accessToken, { cashReceived: true }, 403);
  await post('/sales/' + saleB.id + '/dispute', a.accessToken, { reason: 'Other', description: 'Unauthorized' }, 403);
  await get('/expenses' + qs({ businessId: businessB.id }), a.accessToken, 403);
  await get('/expenses/' + expenseB.id + '/receipt' + qs({ businessId: businessA.id }), a.accessToken, 404);
  assert.equal((await prisma.customer.findUnique({ where: { id: customerB.id } })).fullName, 'Private customer');
  assert.equal((await prisma.sale.findUnique({ where: { id: saleB.id } })).status, 'PENDING_PAYMENT');
  assert.equal(await prisma.saleDispute.count({ where: { saleId: saleB.id } }), 0);
});

test('staff cannot manage subscription, support inbox or foreign roles', async () => {
  await get('/billing/status' + qs({ businessId: businessA.id }), staff.accessToken, 403);
  await get('/billing/status' + qs({ businessId: businessB.id }), a.accessToken, 403);
  await get('/support/inbox', a.accessToken, 403);
  await get('/support/inbox', staff.accessToken, 403);
  await post('/staff-branches/invitations', a.accessToken, { businessId: businessA.id, branchId: branchA.id, roleId: roleB.id, email: 'invite-' + suffix + '@example.com', fullName: 'Foreign role' }, 400);
  assert.equal(await prisma.staffInvitation.count({ where: { businessId: businessA.id } }), 0);
});

test('remembered token stored as hash, logout revokes refresh, password change revokes access', async () => {
  const login = await post('/auth/login', null, { email: a.user.email, password, rememberMe: true });
  const digest = createHash('sha256').update(login.refreshToken).digest('hex');
  const session = await prisma.authSession.findUnique({ where: { tokenHash: digest } });
  assert.equal(session.userId, a.user.id);
  const refreshed = await post('/auth/refresh', null, { refreshToken: login.refreshToken });
  await get('/auth/me', refreshed.accessToken);
  await post('/auth/logout', null, { refreshToken: login.refreshToken });
  await post('/auth/refresh', null, { refreshToken: login.refreshToken }, 401);
  await post('/auth/change-password', a.accessToken, { currentPassword: password, newPassword: 'Updated-password-123!' });
  await get('/auth/me', a.accessToken, 401);
  await get('/auth/me', refreshed.accessToken, 401);
  const next = await post('/auth/login', null, { email: a.user.email, password: 'Updated-password-123!' });
  await get('/auth/me', next.accessToken);
});

test('database-backed offline sale replay cannot deduct inventory twice', async () => {
  const input = { ...scopeB(), expectedUserId: b.user.id, clientRequestId: randomUUID(), recordedAt: new Date().toISOString(), cashReceived: true, items: [{ productId: productB.id, quantity: 2, unitPrice: '100.00' }] };
  const first = await post('/sales/offline-sync', b.accessToken, input);
  const replay = await post('/sales/offline-sync', b.accessToken, input);
  assert.equal(first.id, replay.id);
  assert.equal(await prisma.sale.count({ where: { reference: first.reference } }), 1);
  assert.equal((await prisma.stockBalance.findUnique({ where: { productId_branchId: { productId: productB.id, branchId: branchB.id } } })).quantity, 8);
});

test('email verification gate blocks business access until database-backed challenge succeeds', async () => {
  const smtp = require('../src/auth/smtp-email');
  const original = smtp.sendSmtpEmail;
  const keys = ['KASSA_EMAIL_VERIFICATION_ENABLED','SMTP_HOST','SMTP_PORT','SMTP_USER','SMTP_PASSWORD','SMTP_FROM'];
  const old = Object.fromEntries(keys.map(key => [key,process.env[key]]));
  let delivered;
  try {
    Object.assign(process.env, { KASSA_EMAIL_VERIFICATION_ENABLED: 'true', SMTP_HOST: 'mail.example.com', SMTP_PORT: '465', SMTP_USER: 'no-reply@example.com', SMTP_PASSWORD: 'fixture-only', SMTP_FROM: 'no-reply@example.com' });
    smtp.sendSmtpEmail = async (_config, recipient, _subject, text) => { assert.equal(recipient, b.user.email); delivered = text.match(/is: (\d{6})/)[1]; };
    const profile = await get('/auth/me', b.accessToken);
    assert.equal(profile.emailVerificationRequired, true);
    assert.equal(profile.emailVerifiedAt, null);
    for (const secret of ['emailCodeHash','emailCodeAttempts','emailCodeSends']) assert.equal(Object.hasOwn(profile, secret), false);
    await get('/businesses/mine', b.accessToken, 403);
    await post('/businesses/onboarding', b.accessToken, { businessName: 'Blocked ' + suffix, branches: [{ name: 'Main' }] }, 403);
    await post('/auth/send-email-code', null, {}, 401);
    const send = await post('/auth/send-email-code', b.accessToken, {}, 200);
    assert.match(delivered, /^\d{6}$/);
    assert.equal(send.verified, false);
    const stored = await prisma.user.findUnique({where:{id:b.user.id}});
    assert.equal(stored.emailCodeHash.length,64);
    await post('/auth/send-email-code', b.accessToken, {}, 429);
    await post('/auth/verify-email', b.accessToken, {code: delivered === '000000' ? '000001' : '000000'}, 400);
    await post('/auth/verify-email', b.accessToken, {code: delivered}, 200);
    assert.equal((await get('/auth/me', b.accessToken)).emailVerificationRequired,false);
    assert.equal((await get('/businesses/mine', b.accessToken))[0].id,businessB.id);
    assert.equal((await prisma.user.findUnique({where:{id:b.user.id}})).emailCodeHash,null);
  } finally {
    smtp.sendSmtpEmail = original;
    for (const key of keys) { if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key]; }
  }
});

// ---- Staff removal, discount limits, cancel and refund -------------------
// Earlier tests changed owner A's password, so sign fresh tokens directly.
function tokenFor(userId, ver = 0) {
  return new JwtService({ secret: process.env.JWT_SECRET }).sign(
    { sub: userId, scope: 'access', ver }, { expiresIn: 600, issuer: 'kassa-api', audience: 'kassa-web' });
}
async function ownerAToken() {
  const row = await prisma.user.findUnique({ where: { id: a.user.id }, select: { authVersion: true } });
  return tokenFor(a.user.id, row.authVersion);
}
async function memberOfA(name, permissions, branchId = branchA.id) {
  const user = await prisma.user.create({ data: { email: name + '-' + suffix + '@example.com', fullName: name, passwordHash: 'x' } });
  const role = await prisma.businessRole.create({ data: { businessId: businessA.id, name: name + ' role', permissions } });
  const membership = await prisma.businessMembership.create({ data: { businessId: businessA.id, userId: user.id, roleId: role.id, branchId } });
  return { user, role, membership, token: tokenFor(user.id) };
}
let productA;
async function productInA(owner) {
  if (productA) return productA;
  const category = await post('/inventory/categories', owner, { businessId: businessA.id, name: 'Rules category' });
  productA = await post('/inventory/products', owner, { ...scopeA(), categoryId: category.id, name: 'Rules product', sku: 'RULES-1', sellingPrice: '1000.00', costPrice: '600.00', currentStock: 50, lowStockThreshold: 1 });
  return productA;
}
const stockA = async () => (await prisma.stockBalance.findUnique({ where: { productId_branchId: { productId: productA.id, branchId: branchA.id } } })).quantity;
const del = (path, token, body, status = 200) => expectStatus(path, { method: 'DELETE', token, body }, status);
const sale = (token, extra = {}, status = 201) => post('/sales', token, { ...scopeA(), clientRequestId: randomUUID(), channel: 'CASH', items: [{ productId: productA.id, quantity: 1 }], ...extra }, status);

test('removed staff lose access at once; owner, self and foreign members cannot be removed', async () => {
  const owner = await ownerAToken();
  const leaver = await memberOfA('leaver', ['Manage sales']);
  const manager = await memberOfA('staff-manager', ['Manage staff & branches']);
  const senior = await memberOfA('senior', ['Manage sales', 'View reports & analytics']);
  await get('/sales/catalog' + qs(scopeA()), leaver.token);
  const scope = { businessId: businessA.id };
  // Not a manager, wrong tenant, self, the owner, and a more senior colleague.
  await del('/staff-branches/members/' + leaver.membership.id, leaver.token, scope, 403);
  await del('/staff-branches/members/' + leaver.membership.id, b.accessToken, scope, 403);
  await del('/staff-branches/members/' + leaver.membership.id, b.accessToken, { businessId: businessB.id }, 404);
  await del('/staff-branches/members/' + manager.membership.id, manager.token, scope, 403);
  const ownerMembership = await prisma.businessMembership.findFirst({ where: { businessId: businessA.id, userId: a.user.id } });
  await del('/staff-branches/members/' + ownerMembership.id, manager.token, scope, 403);
  await del('/staff-branches/members/' + senior.membership.id, manager.token, scope, 403);
  assert.equal(await prisma.businessMembership.count({ where: { id: { in: [leaver.membership.id, manager.membership.id, senior.membership.id, ownerMembership.id] } } }), 4);

  await del('/staff-branches/members/' + leaver.membership.id, owner, scope);
  await get('/sales/catalog' + qs(scopeA()), leaver.token, 403);
  assert.deepEqual(await get('/businesses/mine', leaver.token), []);
  await del('/staff-branches/members/' + leaver.membership.id, owner, scope, 404);
  // The person's account and sales history are kept.
  assert.equal(await prisma.user.count({ where: { id: leaver.user.id } }), 1);
});

test('discounts need the permission and stay within the owner-set limit', async () => {
  const owner = await ownerAToken();
  await productInA(owner);
  const plain = await memberOfA('no-discount', ['Manage sales']);
  const trusted = await memberOfA('discounter', ['Manage sales', 'Apply discounts']);
  // Default limit is 10% of the subtotal (1000.00 -> 100.00).
  const denied = await sale(plain.token, { discountAmount: '1.00' }, 403);
  assert.equal(denied.code, 'DISCOUNT_NOT_PERMITTED');
  await sale(plain.token);
  assert.equal(Number((await sale(trusted.token, { discountAmount: '100.00' })).total), 900);
  const above = await sale(trusted.token, { discountAmount: '100.01' }, 403);
  assert.equal(above.code, 'DISCOUNT_ABOVE_LIMIT');
  // The owner is not limited, and only the owner can move the limit.
  assert.equal(Number((await sale(owner, { discountAmount: '999.99' })).total), 0.01);
  const settings = '/businesses/' + businessA.id + '/settings';
  await expectStatus(settings, { method: 'PATCH', token: trusted.token, body: { maxDiscountPercent: 100 } }, 403);
  const withSettings = await memberOfA('settings-staff', ['Manage business settings', 'Manage sales', 'Apply discounts']);
  await expectStatus(settings, { method: 'PATCH', token: withSettings.token, body: { maxDiscountPercent: 100 } }, 403);
  await expectStatus(settings, { method: 'PATCH', token: owner, body: { maxDiscountPercent: 101 } }, 400);
  const updated = await expectStatus(settings, { method: 'PATCH', token: owner, body: { maxDiscountPercent: 25 } }, 200);
  assert.equal(updated.maxDiscountPercent, 25);
  assert.equal(Number((await sale(trusted.token, { discountAmount: '250.00' })).total), 750);
  await sale(trusted.token, { discountAmount: '250.01' }, 403);
  // The same rule applies to sales synchronized from an offline device.
  const offline = discountAmount => ({ ...scopeA(), expectedUserId: plain.user.id, clientRequestId: randomUUID(), recordedAt: new Date().toISOString(), cashReceived: true, discountAmount, items: [{ productId: productA.id, quantity: 1, unitPrice: '1000.00' }] });
  const before = await stockA();
  // Offline the cash is already collected, so a discount outside the rules is
  // held for the owner rather than refused; it is not booked and takes no stock.
  const heldStock = await stockA();
  const unpermitted = await post('/sales/offline-sync', plain.token, offline('50.00'));
  assert.equal(unpermitted.status, 'NEEDS_REVIEW');
  assert.deepEqual(unpermitted.review.reasons.map(reason => reason.code), ['DISCOUNT_NOT_PERMITTED']);
  const aboveLimit = await post('/sales/offline-sync', trusted.token, { ...offline('300.00'), expectedUserId: trusted.user.id });
  assert.equal(aboveLimit.status, 'NEEDS_REVIEW');
  assert.deepEqual(aboveLimit.review.reasons.map(reason => reason.code), ['DISCOUNT_ABOVE_LIMIT']);
  assert.equal(await stockA(), heldStock);
  assert.equal(await stockA(), before);
  assert.equal(Number((await post('/sales/offline-sync', trusted.token, { ...offline('250.00'), expectedUserId: trusted.user.id })).total), 750);
  assert.equal(await stockA(), before - 1);
});

test('unconfirmable channels are refused and unpaid sales can be cancelled without touching stock', async () => {
  const owner = await ownerAToken();
  await productInA(owner);
  const cashier = await memberOfA('canceller', ['Manage sales']);
  for (const channel of ['USSD', 'WALLET']) await sale(cashier.token, { channel }, 400);
  const before = await stockA();
  const pending = await sale(cashier.token);
  await post('/sales/' + pending.id + '/cancel', b.accessToken, {}, 403);
  const cancelled = await post('/sales/' + pending.id + '/cancel', cashier.token, { reason: 'Customer left' });
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal(cancelled.payments[0].status, 'CANCELLED');
  assert.equal((await post('/sales/' + pending.id + '/cancel', cashier.token, {})).status, 'CANCELLED');
  await post('/sales/' + pending.id + '/confirm-cash', cashier.token, { cashReceived: true }, 409);
  assert.equal(await stockA(), before);
  // A paid sale is refunded, never cancelled.
  const paid = await sale(cashier.token);
  await post('/sales/' + paid.id + '/confirm-cash', cashier.token, { cashReceived: true });
  await post('/sales/' + paid.id + '/cancel', cashier.token, {}, 409);
  assert.equal((await prisma.sale.findUnique({ where: { id: paid.id } })).status, 'PAID');
});

test('refunds need the permission, restore stock once and leave an audit trail', async () => {
  const owner = await ownerAToken();
  await productInA(owner);
  const cashier = await memberOfA('seller', ['Manage sales', 'View transactions']);
  const refunder = await memberOfA('refunder', ['Refund sales']);
  const start = await stockA();
  const first = await sale(cashier.token, { items: [{ productId: productA.id, quantity: 3 }] });
  // Not yet paid: nothing to refund.
  await post('/sales/' + first.id + '/refund', owner, { reason: 'Too early', restock: true }, 409);
  await post('/sales/' + first.id + '/confirm-cash', cashier.token, { cashReceived: true });
  assert.equal(await stockA(), start - 3);
  await post('/sales/' + first.id + '/refund', cashier.token, { reason: 'No permission', restock: true }, 403);
  await post('/sales/' + first.id + '/refund', b.accessToken, { reason: 'Other tenant', restock: true }, 403);
  await post('/sales/' + first.id + '/refund', refunder.token, { restock: true }, 400);
  assert.equal((await prisma.sale.findUnique({ where: { id: first.id } })).status, 'PAID');

  const refunded = await post('/sales/' + first.id + '/refund', refunder.token, { reason: 'Wrong item', restock: true });
  assert.equal(refunded.status, 'REFUNDED');
  assert.equal(refunded.payments[0].status, 'REFUNDED');
  assert.equal(await stockA(), start);
  // Repeating the request must not put the stock back a second time.
  assert.equal((await post('/sales/' + first.id + '/refund', owner, { reason: 'Again', restock: true })).status, 'REFUNDED');
  assert.equal(await stockA(), start);
  assert.equal(await prisma.stockMovement.count({ where: { reference: first.reference, reason: 'SALE_REVERSAL', delta: 3 } }), 1);
  const event = await prisma.paymentEvent.findFirst({ where: { payment: { saleId: first.id }, eventType: 'sale.refunded.by.staff' } });
  assert.equal(event.payload.refundedByUserId, refunder.user.id);
  assert.equal(event.payload.reason, 'Wrong item');
  assert.equal(event.payload.restocked, true);

  // Damaged goods: the money is returned but the stock is not.
  const second = await sale(cashier.token, { items: [{ productId: productA.id, quantity: 2 }] });
  await post('/sales/' + second.id + '/confirm-cash', cashier.token, { cashReceived: true });
  await post('/sales/' + second.id + '/refund', owner, { reason: 'Damaged', restock: false });
  assert.equal(await stockA(), start - 2);
  assert.equal(await prisma.stockMovement.count({ where: { reference: second.reference, reason: 'SALE_REVERSAL' } }), 0);
  // Refunded sales leave revenue.
  const today = new Date(Date.now() + 3600000).toISOString().slice(0, 10);
  const reporter = await memberOfA('reporter', ['View reports & analytics']);
  const report = await get('/reports/summary' + qs({ businessId: businessA.id, from: today, to: today, granularity: 'day' }), reporter.token);
  const paidTotal = await prisma.sale.aggregate({ where: { businessId: businessA.id, branchId: branchA.id, status: 'PAID' }, _sum: { total: true } });
  assert.equal(Number(report.summary.paidSales), Number(paidTotal._sum.total ?? 0));
});

test('billing: unfinished invoices never lock a business out and upgrades start at once', async () => {
  const owner = await ownerAToken();
  const keys = ['MONNIFY_ENVIRONMENT', 'MONNIFY_API_KEY', 'MONNIFY_SECRET_KEY', 'MONNIFY_CONTRACT_CODE', 'FRONTEND_URL'];
  const old = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const realFetch = global.fetch;
  // Stand-in for Monnify; every other request still goes to the real test server.
  const gateway = { fail: false, counter: 0, invoices: new Map() };
  const ok = body => new Response(JSON.stringify({ requestSuccessful: true, responseBody: body }), { status: 200 });
  global.fetch = async (url, options) => {
    const target = String(url);
    if (!target.includes('monnify.com')) return realFetch(url, options);
    if (target.endsWith('/auth/login')) return ok({ accessToken: 'token' });
    if (target.includes('/transactions/query')) {
      const invoice = gateway.invoices.get(new URL(target).searchParams.get('paymentReference'));
      if (!invoice) return new Response(JSON.stringify({ requestSuccessful: false }), { status: 404 });
      return ok({ paymentReference: invoice.reference, transactionReference: invoice.txRef, currencyCode: 'NGN', paymentStatus: invoice.paid ? 'PAID' : 'PENDING', amountPaid: invoice.paid ? invoice.amount : 0 });
    }
    if (gateway.fail) return new Response(JSON.stringify({ requestSuccessful: false }), { status: 500 });
    const input = JSON.parse(options.body);
    const invoice = { reference: input.paymentReference, txRef: 'MNFY|' + suffix.slice(0, 8) + '|' + (++gateway.counter), amount: input.amount, paid: false };
    gateway.invoices.set(invoice.reference, invoice);
    return ok({ paymentReference: invoice.reference, transactionReference: invoice.txRef, checkoutUrl: 'https://sandbox.sdk.monnify.com/checkout/' + gateway.counter });
  };
  const scope = { businessId: businessA.id };
  const start = (planCode, status = 201) => post('/billing/initialize', owner, { ...scope, planCode }, status);
  const pay = async reference => { gateway.invoices.get(reference).paid = true; return post('/billing/verify', owner, { ...scope, reference }); };
  const row = reference => prisma.subscriptionCharge.findUnique({ where: { reference } });
  const DAY = 86400000;
  try {
    Object.assign(process.env, { MONNIFY_ENVIRONMENT: 'sandbox', MONNIFY_API_KEY: 'MK_TEST_fixture', MONNIFY_SECRET_KEY: 'fixture-secret', MONNIFY_CONTRACT_CODE: 'fixture-contract', FRONTEND_URL: 'https://kassa.example.com' });
    // Changing plan before paying retires the first invoice instead of blocking.
    const starter = await start('starter_monthly');
    assert.equal((await start('starter_monthly')).reference, starter.reference);
    const growth = await start('growth_monthly');
    assert.notEqual(growth.reference, starter.reference);
    assert.equal((await row(starter.reference)).status, 'SUPERSEDED');
    assert.equal(await prisma.subscriptionCharge.count({ where: { businessId: businessA.id, status: 'PENDING' } }), 1);

    assert.equal((await pay(growth.reference)).status, 'SUCCEEDED');
    let status = await get('/billing/status' + qs(scope), owner);
    assert.equal(status.entitlement.tier, 'growth');
    assert.equal(status.pending, null);

    // A checkout that fails to start leaves nothing behind to block the next try.
    gateway.fail = true;
    await start('business_monthly', 502);
    assert.equal(await prisma.subscriptionCharge.count({ where: { businessId: businessA.id, status: 'PENDING' } }), 0);
    gateway.fail = false;

    // Upgrade: Business starts now, Growth ends now, and its unused month
    // (worth half a Business month) is added on.
    const business = await start('business_monthly');
    assert.equal((await pay(business.reference)).status, 'SUCCEEDED');
    const [oldPlan, newPlan] = [await row(growth.reference), await row(business.reference)];
    assert.equal(oldPlan.periodEnd.getTime(), newPlan.periodStart.getTime());
    assert.ok(Math.abs(newPlan.periodStart.getTime() - Date.now()) < 60000);
    const days = (newPlan.periodEnd.getTime() - newPlan.periodStart.getTime()) / DAY;
    assert.ok(days > 44.9 && days <= 45, 'expected about 45 days, got ' + days);
    status = await get('/billing/status' + qs(scope), owner);
    assert.equal(status.entitlement.tier, 'business');
    assert.equal(status.subscription.status, 'ACTIVE');

    // The retired Starter invoice is paid late: the money still counts, and
    // as a lower plan it queues after Business.
    assert.equal((await pay(starter.reference)).status, 'SUCCEEDED');
    const late = await row(starter.reference);
    assert.equal(late.periodStart.getTime(), newPlan.periodEnd.getTime());
    assert.equal((await get('/billing/status' + qs(scope), owner)).entitlement.tier, 'business');
    // Paying twice for one invoice changes nothing.
    await pay(business.reference);
    assert.equal((await row(business.reference)).periodEnd.getTime(), newPlan.periodEnd.getTime());
    // Staff and other tenants cannot start or verify billing here.
    await post('/billing/initialize', staff.accessToken, { ...scope, planCode: 'starter_monthly' }, 403);
    await post('/billing/verify', b.accessToken, { ...scope, reference: business.reference }, 403);
  } finally {
    global.fetch = realFetch;
    for (const key of keys) { if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key]; }
  }
});

const lagosToday = () => new Date(Date.now() + 3600000).toISOString().slice(0, 10);
const reportA = async owner => get('/reports/summary?' + new URLSearchParams({ businessId: businessA.id, from: lagosToday(), to: lagosToday(), granularity: 'day' }), owner);
const offline = (token, userId, items, extra = {}, status = 201) => post('/sales/offline-sync', token, {
  ...scopeA(), clientRequestId: randomUUID(), expectedUserId: userId,
  recordedAt: new Date(Date.now() - 60000).toISOString(), cashReceived: true, items, ...extra,
}, status);

test('offline sales that do not match are held: the owner approves at the price collected or rejects', async () => {
  const owner = await ownerAToken();
  await productInA(owner);
  const cashier = await memberOfA('offline-cashier', ['Manage sales']);
  const viewer = await memberOfA('offline-viewer', ['View transactions']);
  const startStock = await stockA();
  const before = await reportA(owner);

  // 1. Sold offline at 900 while the catalogue says 1000: held, not rejected.
  const body = { ...scopeA(), clientRequestId: randomUUID(), expectedUserId: cashier.user.id,
    recordedAt: new Date(Date.now() - 60000).toISOString(), cashReceived: true,
    items: [{ productId: productA.id, quantity: 2, unitPrice: '900.00' }] };
  const held = await post('/sales/offline-sync', cashier.token, body);
  assert.equal(held.status, 'NEEDS_REVIEW');
  assert.equal(held.payments[0].status, 'PENDING');
  assert.deepEqual(held.review.reasons.map(reason => reason.code), ['OFFLINE_PRICE_CHANGED']);
  assert.equal(Number(held.total), 1800);
  assert.equal(await stockA(), startStock);
  assert.equal(await prisma.stockMovement.count({ where: { reference: held.reference } }), 0);

  // Nothing counts as revenue while it waits.
  const waiting = await reportA(owner);
  assert.equal(waiting.summary.paidSales, before.summary.paidSales);
  assert.equal(waiting.summary.paidTransactions, before.summary.paidTransactions);
  assert.equal(waiting.summary.pendingTransactions, before.summary.pendingTransactions + 1);

  // The queue is visible to people who may view transactions; only the owner decides.
  await get('/sales/review-queue' + qs(scopeA()), cashier.token, 403);
  await get('/sales/review-queue' + qs(scopeA()), b.accessToken, 403);
  const queue = await get('/sales/review-queue' + qs(scopeA()), viewer.token);
  assert.equal(queue.filter(row => row.id === held.id).length, 1);
  assert.equal(queue.find(row => row.id === held.id).review.reasons.length, 1);
  await post('/sales/' + held.id + '/review', cashier.token, { decision: 'APPROVE' }, 403);
  await post('/sales/' + held.id + '/review', viewer.token, { decision: 'APPROVE' }, 403);
  await post('/sales/' + held.id + '/review', b.accessToken, { decision: 'APPROVE' }, 403);
  await post('/sales/' + held.id + '/review', owner, { decision: 'MAYBE' }, 400);
  // A held sale cannot be pushed through the normal payment, cancel or refund routes.
  await post('/sales/' + held.id + '/confirm-cash', cashier.token, { cashReceived: true }, 409);
  await post('/sales/' + held.id + '/cancel', cashier.token, {}, 409);
  await post('/sales/' + held.id + '/refund', owner, { reason: 'test', restock: true }, 409);
  assert.equal((await get('/sales/' + held.id, owner)).status, 'NEEDS_REVIEW');

  const approved = await post('/sales/' + held.id + '/review', owner, { decision: 'APPROVE', note: 'Promo price agreed' });
  assert.equal(approved.status, 'PAID');
  assert.equal(approved.payments[0].status, 'SUCCEEDED');
  assert.equal(Number(approved.total), 1800);
  assert.equal(Number(approved.items[0].unitPrice), 900);
  assert.equal(approved.review, null);
  assert.equal(await stockA(), startStock - 2);
  // Repeating the decision changes nothing; the opposite decision is refused.
  assert.equal((await post('/sales/' + held.id + '/review', owner, { decision: 'APPROVE' })).status, 'PAID');
  await post('/sales/' + held.id + '/review', owner, { decision: 'REJECT' }, 409);
  assert.equal(await stockA(), startStock - 2);
  assert.equal(await prisma.stockMovement.count({ where: { reference: held.reference, reason: 'SALE', delta: -2 } }), 1);
  // The device retrying the upload gets the same sale back, now paid.
  const retried = await post('/sales/offline-sync', cashier.token, body);
  assert.equal(retried.id, held.id);
  assert.equal(retried.status, 'PAID');
  assert.equal(await stockA(), startStock - 2);

  const after = await reportA(owner);
  assert.equal(Number(after.summary.paidSales) - Number(before.summary.paidSales), 1800);
  assert.equal(after.summary.paidTransactions, before.summary.paidTransactions + 1);
  const units = report => report.products.find(row => row.id === productA.id)?.unitsSold ?? 0;
  assert.equal(units(after) - units(before), 2);

  // 2. A rejected sale is cancelled: no stock, no revenue, and it stays rejected.
  const second = { ...body, clientRequestId: randomUUID(), items: [{ productId: productA.id, quantity: 1, unitPrice: '1.00' }] };
  const doubtful = await post('/sales/offline-sync', cashier.token, second);
  assert.equal(doubtful.status, 'NEEDS_REVIEW');
  const rejected = await post('/sales/' + doubtful.id + '/review', owner, { decision: 'REJECT', note: 'Price not agreed' });
  assert.equal(rejected.status, 'CANCELLED');
  assert.equal(rejected.payments[0].status, 'CANCELLED');
  await post('/sales/' + doubtful.id + '/review', owner, { decision: 'APPROVE' }, 409);
  assert.equal((await post('/sales/offline-sync', cashier.token, second)).status, 'CANCELLED');
  assert.equal(await stockA(), startStock - 2);
  assert.equal((await reportA(owner)).summary.paidSales, after.summary.paidSales);
  const rejection = await prisma.paymentEvent.findFirst({ where: { paymentId: rejected.payments[0].id, eventType: 'offline.sale.review.rejected' } });
  assert.equal(rejection.payload.note, 'Price not agreed');

  // 3. More sold offline than stock on record: approval takes what exists and
  // a later refund returns only that, so stock is never invented.
  const left = await stockA();
  const oversold = await offline(cashier.token, cashier.user.id, [{ productId: productA.id, quantity: left + 5, unitPrice: '1000.00' }]);
  assert.deepEqual(oversold.review.reasons.map(reason => reason.code), ['OFFLINE_STOCK_CONFLICT']);
  assert.equal(await stockA(), left);
  const booked = await post('/sales/' + oversold.id + '/review', owner, { decision: 'APPROVE' });
  assert.equal(booked.status, 'PAID');
  assert.equal(await stockA(), 0);
  const approval = await prisma.paymentEvent.findFirst({ where: { paymentId: booked.payments[0].id, eventType: 'offline.sale.review.approved' } });
  assert.deepEqual(approval.payload.stockShortfall.map(row => [row.productId, row.missing]), [[productA.id, 5]]);
  assert.equal((await post('/sales/' + oversold.id + '/refund', owner, { reason: 'Stock count was wrong', restock: true })).status, 'REFUNDED');
  assert.equal(await stockA(), left);

  // 4. A sale uploaded long after it was made is held too, and one that matches is still booked at once.
  const old = await offline(cashier.token, cashier.user.id, [{ productId: productA.id, quantity: 1, unitPrice: '1000.00' }],
    { recordedAt: new Date(Date.now() - 40 * 86400000).toISOString() });
  assert.deepEqual(old.review.reasons.map(reason => reason.code), ['OFFLINE_SALE_TOO_OLD']);
  const clean = await offline(cashier.token, cashier.user.id, [{ productId: productA.id, quantity: 1, unitPrice: '1000.00' }]);
  assert.equal(clean.status, 'PAID');
  assert.equal(clean.review, null);
  assert.equal(await stockA(), left - 1);
});

test('an owner cannot delete their account while staff or open invitations remain', async () => {
  const email = 'owner-c-' + suffix + '@example.com';
  // Created directly so this test does not use up the sign-up rate limit.
  const { hash } = require('bcryptjs');
  const ownerC = await prisma.user.create({ data: { email, fullName: 'owner-c', passwordHash: await hash(password, 4) } });
  const c = { accessToken: tokenFor(ownerC.id) };
  const businessC = await post('/businesses/onboarding', c.accessToken, { businessName: 'Test C ' + suffix, branches: [{ name: 'Main' }] });
  const branchC = businessC.branches[0];
  const role = await prisma.businessRole.create({ data: { businessId: businessC.id, name: 'Till', permissions: ['Manage sales'] } });
  const closing = { password, confirmation: 'DELETE ACCOUNT' };

  const invitation = await prisma.staffInvitation.create({ data: {
    businessId: businessC.id, roleId: role.id, branchId: branchC.id, email: 'invitee-' + suffix + '@example.com',
    fullName: 'Invitee', tokenHash: createHash('sha256').update(randomUUID()).digest('hex'),
    expiresAt: new Date(Date.now() + 86400000) } });
  const hire = await prisma.user.create({ data: { email: 'hire-' + suffix + '@example.com', fullName: 'Hire', passwordHash: 'x' } });
  const membership = await prisma.businessMembership.create({ data: { businessId: businessC.id, userId: hire.id, roleId: role.id, branchId: branchC.id } });

  const both = await del('/auth/me', c.accessToken, closing, 409);
  assert.match(both.message, /1 staff member and 1 pending invitation/);
  assert.match(both.message, /Test C/);
  await post('/staff-branches/invitations/' + invitation.id + '/revoke', c.accessToken, { businessId: businessC.id });
  const staffOnly = await del('/auth/me', c.accessToken, closing, 409);
  assert.match(staffOnly.message, /1 staff member\./);
  // Still signed in and still the owner: nothing was half-deleted.
  assert.equal((await get('/auth/me', c.accessToken)).email, email);

  await del('/staff-branches/members/' + membership.id, c.accessToken, { businessId: businessC.id });
  // A former staff member who closed their own login cannot sign in and does not block.
  const gone = await prisma.user.create({ data: { email: 'deleted_' + randomUUID() + '@accounts.invalid', fullName: 'Deleted Kassa user', passwordHash: 'x' } });
  await prisma.businessMembership.create({ data: { businessId: businessC.id, userId: gone.id, roleId: role.id, branchId: branchC.id } });
  const closed = await del('/auth/me', c.accessToken, closing);
  assert.equal(closed.closed, true);
  await get('/auth/me', c.accessToken, 401);
});

// ---- Email proof for invited staff; numbers beyond the latest 100 sales ----
test('invited staff must confirm their email once verification is switched on', async () => {
  const owner = await ownerAToken();
  const role = await prisma.businessRole.create({ data: { businessId: businessA.id, name: 'Invite role ' + suffix, permissions: ['Manage sales'] } });
  const invite = email => post('/staff-branches/invitations', owner, { businessId: businessA.id, roleId: role.id, branchId: branchA.id, email, fullName: 'Invited Person' });
  const first = await invite('invited-off-' + suffix + '@example.com');
  const second = await invite('invited-on-' + suffix + '@example.com');

  // Verification off (today's production setting): nothing changes for the invitee.
  const relaxed = await post('/staff-branches/invitations/register', null, { token: first.token, password });
  assert.equal(relaxed.emailVerificationRequired, false);
  assert.equal((await get('/businesses/mine', relaxed.accessToken))[0].id, businessA.id);
  // ...but the account is recorded as unproven, so switching verification on later covers it.
  assert.equal((await prisma.user.findUnique({ where: { id: relaxed.user.id } })).emailVerificationRequired, true);

  const smtp = require('../src/auth/smtp-email');
  const original = smtp.sendSmtpEmail;
  const keys = ['KASSA_EMAIL_VERIFICATION_ENABLED','SMTP_HOST','SMTP_PORT','SMTP_USER','SMTP_PASSWORD','SMTP_FROM'];
  const old = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  try {
    Object.assign(process.env, { KASSA_EMAIL_VERIFICATION_ENABLED: 'true', SMTP_HOST: 'mail.example.com', SMTP_PORT: '465', SMTP_USER: 'no-reply@example.com', SMTP_PASSWORD: 'fixture-only', SMTP_FROM: 'no-reply@example.com' });
    let delivered, recipient;
    smtp.sendSmtpEmail = async (_config, to, _subject, text) => { recipient = to; delivered = text.match(/is: (\d{6})/)[1]; };
    const strict = await post('/staff-branches/invitations/register', null, { token: second.token, password });
    assert.equal(strict.emailVerificationRequired, true);
    // Holding the invite link is not enough: no business data until the code sent to that inbox is entered.
    const blocked = await get('/businesses/mine', strict.accessToken, 403);
    assert.equal(blocked.code, 'EMAIL_VERIFICATION_REQUIRED');
    await get('/sales/catalog' + qs(scopeA()), strict.accessToken, 403);
    await post('/auth/send-email-code', strict.accessToken, {}, 200);
    assert.equal(recipient, 'invited-on-' + suffix + '@example.com');
    await post('/auth/verify-email', strict.accessToken, { code: delivered === '000000' ? '000001' : '000000' }, 400);
    await get('/businesses/mine', strict.accessToken, 403);
    await post('/auth/verify-email', strict.accessToken, { code: delivered }, 200);
    assert.equal((await get('/businesses/mine', strict.accessToken))[0].id, businessA.id);
  } finally {
    smtp.sendSmtpEmail = original;
    for (const key of keys) { if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key]; }
  }
});

test('sales are paged, searched, totalled and exported in the database, beyond the latest 100', async () => {
  const { hash } = require('bcryptjs');
  const ownerD = await prisma.user.create({ data: { email: 'owner-d-' + suffix + '@example.com', fullName: 'Owner D', passwordHash: await hash(password, 4) } });
  const token = tokenFor(ownerD.id);
  const businessD = await post('/businesses/onboarding', token, { businessName: 'Test D ' + suffix, branches: [{ name: 'Main' }, { name: 'Second' }] });
  const main = businessD.branches.find(x => x.name === 'Main'), secondBranch = businessD.branches.find(x => x.name === 'Second');
  const scope = { businessId: businessD.id, branchId: main.id };
  const cashier = await prisma.user.create({ data: { email: 'zainab-' + suffix + '@example.com', fullName: 'Zainab Till', passwordHash: 'x' } });
  const till = await prisma.businessRole.create({ data: { businessId: businessD.id, name: 'Till only', permissions: ['Manage sales'] } });
  await prisma.businessMembership.create({ data: { businessId: businessD.id, userId: cashier.id, roleId: till.id, branchId: main.id } });

  const now = Date.now(), dayStart = Date.parse(new Date(now + 3600000).toISOString().slice(0, 10) + 'T00:00:00Z') - 3600000;
  const BULK = 5200;
  const sales = [], payments = [];
  const add = (extra, payment) => {
    const id = randomUUID();
    sales.push({ id, reference: 'T-' + id, businessId: businessD.id, branchId: main.id, cashierId: ownerD.id, status: 'PAID',
      subtotal: '100.00', discount: '0.00', total: '100.00', createdAt: new Date(Math.max(dayStart, now - (sales.length % 30) * 1000)), ...extra });
    if (payment !== null) payments.push({ reference: 'TP-' + id, businessId: businessD.id, saleId: id, channel: 'CASH', status: 'SUCCEEDED', amount: extra?.total ?? '100.00', confirmedAt: new Date(), ...payment });
    return id;
  };
  for (let i = 0; i < BULK; i++) add({}, {});
  const posId = add({ total: '250.00', subtotal: '250.00', customerNameSnapshot: 'Ngozi Bello', cashierId: cashier.id }, { channel: 'POS' });
  for (let i = 0; i < 3; i++) add({ status: 'PENDING_PAYMENT' }, { status: 'PENDING', confirmedAt: null });
  add({ status: 'PENDING_PAYMENT' }, { status: 'FAILED', confirmedAt: null, channel: 'CARD' });
  add({ status: 'CANCELLED' }, { status: 'CANCELLED', confirmedAt: null });
  add({ total: '999.00', subtotal: '999.00' }, { provider: 'PAYSTACK_TEST', channel: 'CARD' });
  const yesterdayId = add({ createdAt: new Date(dayStart - 3600000), total: '70.00', subtotal: '70.00' }, {});
  add({ branchId: secondBranch.id, total: '5000.00', subtotal: '5000.00' }, {});
  await prisma.sale.createMany({ data: sales });
  await prisma.payment.createMany({ data: payments });
  const inMain = sales.length - 1, realPaidToday = BULK + 1, receivedToday = BULK * 100 + 250;

  // The old list is still the latest 100; anything summed from it is wrong past that.
  assert.equal((await get('/sales' + qs(scope), token)).length, 100);

  // Today: every paid sale in the branch, test payments and other branches excluded.
  const today = await get('/sales/today' + qs(scope), token);
  assert.equal(today.today.paidSales, realPaidToday);
  assert.equal(Number(today.today.amountReceived), receivedToday);
  await get('/sales/today' + qs(scope), tokenFor(cashier.id), 403);
  await get('/sales/today' + qs(scope), b.accessToken, 403);

  // Paging: totals cover every match, pages do not overlap, the last page holds the remainder.
  const page = (params, who = token, status = 200) => get('/sales/page' + qs({ ...scope, ...params }), who, status);
  const firstPage = await page({ pageSize: 100 });
  assert.equal(firstPage.total, inMain);
  assert.equal(firstPage.pages, Math.ceil(inMain / 100));
  assert.equal(firstPage.items.length, 100);
  assert.equal(firstPage.summary.successful, realPaidToday + 1);
  assert.equal(Number(firstPage.summary.received), receivedToday + 70);
  assert.equal(firstPage.summary.pending, 3);
  assert.equal(firstPage.summary.failed, 1);
  const secondPage = await page({ pageSize: 100, page: 2 });
  assert.equal(new Set([...firstPage.items, ...secondPage.items].map(row => row.id)).size, 200);
  const lastPage = await page({ pageSize: 100, page: firstPage.pages });
  assert.equal(lastPage.items.length, inMain - (firstPage.pages - 1) * 100);
  assert.equal((await page({ pageSize: 100, page: firstPage.pages + 1 })).items.length, 0);

  // Search and filters run over all sales, not the page in view.
  const byReference = await page({ q: ('T-' + posId).slice(0, 20).toLowerCase() });
  assert.deepEqual(byReference.items.map(row => row.id), [posId]);
  assert.equal((await page({ q: 'ngozi' })).total, 1);
  assert.equal((await page({ q: 'zainab' })).total, 1);
  assert.equal((await page({ q: 'no such customer' })).total, 0);
  assert.equal((await page({ status: 'PENDING' })).total, 3);
  assert.equal((await page({ status: 'FAILED' })).total, 1);
  assert.equal((await page({ status: 'CANCELLED' })).total, 1);
  assert.equal((await page({ status: 'SUCCESS' })).total, BULK + 3);
  assert.equal((await page({ channel: 'POS' })).total, 1);
  assert.equal((await page({ channel: 'CARD' })).total, 2);
  const yesterday = new Date(dayStart).toISOString().slice(0, 10);
  const dated = await page({ from: yesterday, to: yesterday });
  assert.deepEqual(dated.items.map(row => row.id), [yesterdayId]);
  assert.equal(Number(dated.summary.received), 70);
  const todayOnly = new Date(now + 3600000).toISOString().slice(0, 10);
  assert.equal((await page({ from: todayOnly, to: todayOnly })).total, inMain - 1);
  for (const bad of [{ pageSize: 5 }, { pageSize: 101 }, { page: 0 }, { status: 'PAID' }, { channel: 'BITCOIN' }, { from: '2026-13-40' }, { from: todayOnly, to: yesterday }]) await page(bad, token, 400);
  await page({}, tokenFor(cashier.id), 403);
  await page({}, b.accessToken, 403);
  await page({ branchId: branchB.id }, token, 404);

  // Export: batches of 2,000 until "next" is null; every matching sale exactly once.
  const exported = [];
  let after, batches = 0;
  do {
    const batch = await get('/sales/export' + qs({ ...scope, ...(after ? { after } : {}) }), token);
    assert.ok(batch.items.length <= 2000);
    exported.push(...batch.items.map(row => row.id));
    after = batch.next; batches++;
  } while (after && batches < 10);
  assert.equal(batches, Math.ceil(inMain / 2000));
  assert.equal(exported.length, inMain);
  assert.equal(new Set(exported).size, inMain);
  assert.equal((await get('/sales/export' + qs({ ...scope, status: 'PENDING' }), token)).items.length, 3);
  await get('/sales/export' + qs({ ...scope, after: saleB.id }), token, 400);
  await get('/sales/export' + qs(scope), tokenFor(cashier.id), 403);

  // Business data export: more than 5,000 transactions no longer fails; it continues in batches.
  const firstBatch = await post('/businesses/' + businessD.id + '/export', token, { sections: ['transactions', 'branches'], dateRange: 'ALL' });
  const transactions = firstBatch.datasets.find(set => set.key === 'transactions');
  assert.equal(transactions.rows.length, 5000);
  assert.equal(typeof transactions.next, 'string');
  const rest = await post('/businesses/' + businessD.id + '/export', token, { sections: ['transactions'], dateRange: 'ALL', after: transactions.next });
  const remainder = rest.datasets[0];
  assert.equal(remainder.next, null);
  assert.equal(transactions.rows.length + remainder.rows.length, sales.length);
  assert.equal(new Set([...transactions.rows, ...remainder.rows].map(row => row[0])).size, sales.length);
  await post('/businesses/' + businessD.id + '/export', token, { sections: ['transactions', 'branches'], after: transactions.next }, 400);
  await post('/businesses/' + businessD.id + '/export', token, { sections: ['transactions'], after: saleB.id }, 400);
}, { timeout: 120000 });

// ---- Audit trail, seniority, onboarding retries, session rotation ----
const patch = (path, token, body, status = 200) => expectStatus(path, { method: 'PATCH', token, body }, status);
const sha = value => createHash('sha256').update(value).digest('hex');

test('restocks, corrections and price edits record who made them', async () => {
  const owner = await ownerAToken();
  await productInA(owner);
  const stocker = await memberOfA('stock-keeper', ['Manage products & inventory']);
  const outsider = await memberOfA('sales-only', ['Manage sales']);
  const history = (token, status = 200) => get('/inventory/products/' + productA.id + '/history' + qs(scopeA()), token, status);
  const before = await history(owner);

  await post('/inventory/products/' + productA.id + '/restock', stocker.token, { ...scopeA(), quantity: 7, supplierRef: 'INV-77', note: 'Weekly delivery' });
  const current = await stockA();
  await post('/inventory/products/' + productA.id + '/adjust-stock', owner, { ...scopeA(), expectedStock: current, correctedStock: current - 1, reason: 'One damaged in store' });
  const product = await prisma.product.findUnique({ where: { id: productA.id }, select: { categoryId: true, lowStockThreshold: true } });
  const edit = extra => patch('/inventory/products/' + productA.id, owner, { ...scopeA(), categoryId: product.categoryId, name: 'Rules product', sku: 'RULES-1', sellingPrice: '1000.00', costPrice: '600.00', lowStockThreshold: product.lowStockThreshold, ...extra });
  await edit({ name: 'Rules product' });                       // nothing about price changed
  await edit({ sellingPrice: '1000' });                        // same price written differently
  await edit({ sellingPrice: '1250.00' });                     // selling price up
  await edit({ sellingPrice: '1250.00', costPrice: '650.00' }); // cost price up

  const after = await history(owner);
  const restock = after.movements.find(row => row.reason === 'RESTOCK' && row.delta === 7);
  assert.equal(restock.by, stocker.user.fullName);
  assert.equal(restock.reference, 'INV-77');
  const correction = after.movements.find(row => row.reason === 'ADJUSTMENT' && row.delta === -1);
  assert.equal(correction.by, a.user.fullName);
  assert.equal(correction.reference, null); // the internal user id is not shown as text
  assert.equal(after.priceChanges.length - before.priceChanges.length, 2);
  const [costEdit, priceEdit] = after.priceChanges;
  assert.deepEqual([Number(priceEdit.oldSellingPrice), Number(priceEdit.newSellingPrice), Number(priceEdit.oldCostPrice), Number(priceEdit.newCostPrice)], [1000, 1250, 600, 600]);
  assert.deepEqual([Number(costEdit.oldSellingPrice), Number(costEdit.newSellingPrice), Number(costEdit.oldCostPrice), Number(costEdit.newCostPrice)], [1250, 1250, 600, 650]);
  assert.equal(priceEdit.by, a.user.fullName);
  await history(outsider.token, 403);
  await history(b.accessToken, 403);
  // Put the price back so later tests see the catalogue they expect.
  await edit({});
});

test('a staff manager cannot move or demote staff senior to them', async () => {
  const owner = await ownerAToken();
  const manager = await memberOfA('junior-manager', ['Manage staff & branches', 'Manage sales']);
  const senior = await memberOfA('senior-staff', ['Manage staff & branches', 'Manage sales', 'View reports & analytics']);
  const junior = await memberOfA('junior-staff', ['Manage sales']);
  const basic = await prisma.businessRole.create({ data: { businessId: businessA.id, name: 'Basic ' + suffix, permissions: ['Manage sales'] } });
  const membership = async person => (await prisma.businessMembership.findUnique({ where: { businessId_userId: { businessId: businessA.id, userId: person.user.id } } }));
  const seniorBefore = await membership(senior);
  const change = (token, person, status) => membership(person).then(row => patch('/staff-branches/members/' + row.id, token, { businessId: businessA.id, roleId: basic.id, branchId: branchA.id }, status));

  // The role being given is one the manager holds, so only the seniority check can stop this.
  const refused = await change(manager.token, senior, 403);
  assert.match(refused.message, /beyond your own/);
  assert.equal((await membership(senior)).roleId, seniorBefore.roleId);
  await change(manager.token, junior, 200);          // someone at or below the manager's level is fine
  assert.equal((await membership(junior)).roleId, basic.id);
  await change(owner, senior, 200);                  // the owner can change anyone
  assert.equal((await membership(senior)).roleId, basic.id);
});

test('retrying business setup with the same key returns the same business', async () => {
  const make = async name => {
    const user = await prisma.user.create({ data: { email: name + '-' + suffix + '@example.com', fullName: name, passwordHash: 'x' } });
    return tokenFor(user.id);
  };
  const owner = await make('owner-e'), other = await make('owner-f');
  const key = randomUUID();
  const setup = { businessName: 'Test E ' + suffix, branches: [{ name: 'Main' }], clientRequestId: key };
  const first = await post('/businesses/onboarding', owner, setup);
  const retry = await post('/businesses/onboarding', owner, setup);
  assert.equal(retry.id, first.id);
  assert.deepEqual(retry.branches, first.branches);
  assert.equal((await get('/businesses/mine', owner)).length, 1);
  // The key never hands a business to anyone but its creator.
  await post('/businesses/onboarding', other, setup, 409);
  assert.equal((await get('/businesses/mine', other)).length, 0);
  // Two copies sent at the same moment still make one business.
  const racing = { businessName: 'Test G ' + suffix, branches: [{ name: 'Main' }], clientRequestId: randomUUID() };
  const pair = await Promise.all([post('/businesses/onboarding', other, racing), post('/businesses/onboarding', other, racing)]);
  assert.equal(pair[0].id, pair[1].id);
  assert.equal((await get('/businesses/mine', other)).length, 1);
  await post('/businesses/onboarding', owner, { ...setup, clientRequestId: 'not-a-uuid' }, 400);
  // Without a key the old behaviour is unchanged (older apps).
  await post('/businesses/onboarding', owner, { businessName: 'Second E ' + suffix, branches: [{ name: 'Main' }] });
  assert.equal((await get('/businesses/mine', owner)).length, 2);
});

test('refresh tokens rotate; older apps keep working; a retired token ends the session', async () => {
  const session = async (seconds = 30 * 86400) => {
    const token = randomUUID() + randomUUID();
    const row = await prisma.authSession.create({ data: { userId: a.user.id, tokenHash: sha(token), expiresAt: new Date(Date.now() + seconds * 1000) } });
    return { token, id: row.id };
  };
  const refresh = (token, status = 201) => post('/auth/refresh', null, { refreshToken: token }, status);

  // An app that ignores the replacement token (every build before this one) is unaffected.
  const legacy = await session();
  for (let i = 0; i < 4; i++) assert.ok((await refresh(legacy.token)).accessToken);

  const s = await session();
  const first = await refresh(s.token);
  assert.ok(first.refreshToken && first.refreshToken !== s.token);
  assert.equal(first.rememberMe, true);
  assert.ok(first.refreshExpiresInSeconds > 29 * 86400);
  // Parallel refreshes (several tabs) all receive the same replacement.
  const parallel = await Promise.all([1, 2, 3, 4].map(() => refresh(s.token)));
  assert.deepEqual([...new Set(parallel.map(row => row.refreshToken))], [first.refreshToken]);
  assert.equal((await get('/auth/me', first.accessToken)).id, a.user.id);

  // Using the replacement makes it current and yields the next one.
  const burst = await Promise.all([1, 2, 3].map(() => refresh(first.refreshToken)));
  const second = burst[0].refreshToken;
  assert.ok(second !== first.refreshToken && second !== s.token);
  assert.deepEqual([...new Set(burst.map(row => row.refreshToken))], [second]);
  // A request that was already on its way with the old token is brought up to date, not logged out.
  assert.equal((await refresh(s.token)).refreshToken, first.refreshToken);
  const stored = await prisma.authSession.findUnique({ where: { id: s.id } });
  assert.equal(stored.tokenHash, sha(first.refreshToken));
  assert.equal(stored.previousTokenHash, sha(s.token));
  assert.equal(stored.expiresAt.getTime(), (await prisma.authSession.findUnique({ where: { id: s.id } })).expiresAt.getTime());

  // After the overlap, the retired token is proof that two parties hold the session: it is ended for both.
  await prisma.authSession.update({ where: { id: s.id }, data: { previousValidUntil: new Date(Date.now() - 1000) } });
  await refresh(s.token, 401);
  await refresh(first.refreshToken, 401);
  await refresh(second, 401);
  assert.ok((await prisma.authSession.findUnique({ where: { id: s.id } })).revokedAt);
  // Other sessions of the same user are untouched.
  assert.ok((await refresh(legacy.token)).accessToken);

  // Signing out works with whichever token the app holds, including one not yet used.
  const out = await session();
  const pending = (await refresh(out.token)).refreshToken;
  await post('/auth/logout', null, { refreshToken: pending });
  await refresh(out.token, 401);
  await refresh(pending, 401);

  // A sign-in without "Remember me" is reported as such, so the browser keeps it tab-length.
  const short = await session(86400);
  assert.equal((await refresh(short.token)).rememberMe, false);
  await refresh(randomUUID() + randomUUID(), 401);
});

test('a new password must be at least 12 characters wherever it is set', async () => {
  const token = await ownerAToken();
  await post('/auth/change-password', token, { currentPassword: password, newPassword: 'Short-pw-1' }, 400);
  await post('/auth/change-password', token, { currentPassword: password, newPassword: 'Eleven-ch-1' }, 400);
});

test('with verification on, sign-up answers the same for new and taken emails and signs in only after the code', async () => {
  const { AuthService } = require('../src/auth/auth.service');
  const auth = app.get(AuthService);
  const smtp = require('../src/auth/smtp-email');
  const original = smtp.sendSmtpEmail;
  const keys = ['KASSA_EMAIL_VERIFICATION_ENABLED','SMTP_HOST','SMTP_PORT','SMTP_USER','SMTP_PASSWORD','SMTP_FROM'];
  const old = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const fresh = 'signup-new-' + suffix + '@example.com';
  const established = await prisma.user.create({ data: { email: 'signup-old-' + suffix + '@example.com', fullName: 'Old Owner', passwordHash: await require('bcryptjs').hash(password, 4), emailVerificationRequired: true, emailVerifiedAt: new Date() } });
  const verify = (body, status = 201) => post('/auth/signup/verify', null, body, status);
  try {
    Object.assign(process.env, { KASSA_EMAIL_VERIFICATION_ENABLED: 'true', SMTP_HOST: 'mail.example.com', SMTP_PORT: '465', SMTP_USER: 'no-reply@example.com', SMTP_PASSWORD: 'fixture-only', SMTP_FROM: 'no-reply@example.com' });
    const mail = [];
    smtp.sendSmtpEmail = async (_config, to, subject, text) => { mail.push({ to, subject, code: text.match(/is: (\d{6})/)?.[1] ?? null }); };
    const shape = body => JSON.stringify({ ...body, email: 'x', message: body.message.replaceAll(body.email, 'x') });

    // A new email (through the real route): no session, no user id, a code is emailed.
    const created = await post('/auth/register', null, { email: fresh, fullName: 'New Owner', password });
    assert.equal(created.pendingVerification, true);
    for (const leaked of ['accessToken', 'refreshToken', 'user', 'id']) assert.equal(Object.hasOwn(created, leaked), false);
    assert.deepEqual(mail.map(row => [row.to, !!row.code]), [[fresh, true]]);
    const firstCode = mail[0].code;

    // An email that already has an account: identical answer, password untouched, owner told by email.
    const taken = await auth.register({ email: established.email, fullName: 'Someone Else', password: 'Another-password-456!' });
    assert.equal(shape(taken), shape(created));
    assert.equal(mail.length, 2);
    assert.deepEqual([mail[1].to, mail[1].code, mail[1].subject], [established.email, null, 'You already have a KASSA account']);
    const kept = await prisma.user.findUnique({ where: { id: established.id } });
    assert.equal(kept.fullName, 'Old Owner');
    assert.equal(kept.passwordHash, established.passwordHash);
    // Asking again straight away sends no second notice (no inbox flooding) and still answers the same.
    assert.equal(shape(await auth.register({ email: established.email, fullName: 'Someone Else', password: 'Another-password-456!' })), shape(created));
    assert.equal(mail.length, 2);
    // An account that already runs a business is never overwritten either, confirmed or not.
    const ownerBefore = await prisma.user.findUnique({ where: { id: a.user.id } });
    assert.equal(shape(await auth.register({ email: a.user.email, fullName: 'Hijack', password: 'Another-password-456!' })), shape(created));
    const ownerAfter = await prisma.user.findUnique({ where: { id: a.user.id } });
    assert.equal(ownerAfter.passwordHash, ownerBefore.passwordHash);
    assert.equal(ownerAfter.fullName, ownerBefore.fullName);

    // Finishing needs the email, the password chosen and the code. Every failure reads the same.
    const wrong = [
      { email: fresh, password, code: firstCode === '000000' ? '000001' : '000000' },
      { email: fresh, password: 'Wrong-password-000!', code: firstCode },
      { email: 'nobody-' + suffix + '@example.com', password, code: firstCode },
    ];
    const messages = [];
    for (const body of wrong) messages.push((await verify(body, 400)).message);
    assert.equal(new Set(messages).size, 1);
    await verify({ email: fresh, password, code: '12345' }, 400);

    // Someone else re-registering an unfinished sign-up replaces its password and voids the old code,
    // so whoever reads the inbox ends up with a password only they know.
    await prisma.user.update({ where: { email: fresh }, data: { emailCodeIssuedAt: new Date(Date.now() - 61000) } });
    const mine = 'Really-mine-789!';
    assert.equal(shape(await auth.register({ email: fresh, fullName: 'Real Owner', password: mine })), shape(created));
    const secondCode = mail.at(-1).code;
    assert.ok(secondCode && mail.at(-1).to === fresh);
    await verify({ email: fresh, password, code: secondCode }, 400);      // the earlier password no longer works
    await verify({ email: fresh, password: mine, code: firstCode === secondCode ? '999999' : firstCode }, 400);
    await prisma.user.update({ where: { email: fresh }, data: { emailCodeAttempts: 0 } });
    const done = await verify({ email: fresh, password: mine, code: secondCode });
    assert.ok(done.accessToken && done.refreshToken);
    assert.equal(done.user.fullName, 'Real Owner');
    assert.equal(done.emailVerificationRequired, false);
    assert.deepEqual(await get('/businesses/mine', done.accessToken), []);
    await verify({ email: fresh, password: mine, code: secondCode }, 400); // a code works once
    // Now that it is confirmed, another sign-up attempt cannot touch it.
    await auth.register({ email: fresh, fullName: 'Late Hijack', password: 'Another-password-456!' });
    assert.equal((await prisma.user.findUnique({ where: { email: fresh } })).fullName, 'Real Owner');
  } finally {
    smtp.sendSmtpEmail = original;
    for (const key of keys) { if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key]; }
  }
  // With verification off the route is closed and sign-up behaves as it always has.
  await verify({ email: fresh, password, code: '123456' }, 403);
});

test('people listed during setup are shown to the owner and can be cleared; unused Paystack routes are closed', async () => {
  const user = await prisma.user.create({ data: { email: 'owner-h-' + suffix + '@example.com', fullName: 'Owner H', passwordHash: 'x' } });
  const token = tokenFor(user.id);
  const business = await post('/businesses/onboarding', token, {
    businessName: 'Test H ' + suffix, branches: [{ name: 'Main' }], payoutSchedule: 'weekly',
    staff: [{ fullName: 'Bola Till', role: 'Cashier', phone: '08030000000' }, { fullName: 'Chidi Store', role: 'Inventory Manager' }],
  });
  const summary = await get('/staff-branches/summary' + qs({ businessId: business.id }), token);
  assert.deepEqual(summary.setupDrafts.map(row => [row.fullName, row.roleName, row.phone]), [['Bola Till', 'Cashier', '08030000000'], ['Chidi Store', 'Inventory Manager', null]]);
  // Another business cannot read or clear them.
  await del('/staff-branches/setup-drafts/' + summary.setupDrafts[0].id, b.accessToken, { businessId: business.id }, 403);
  await del('/staff-branches/setup-drafts/' + summary.setupDrafts[0].id, b.accessToken, { businessId: businessB.id }, 404);
  await del('/staff-branches/setup-drafts/' + summary.setupDrafts[0].id, token, { businessId: business.id });
  await del('/staff-branches/setup-drafts/' + summary.setupDrafts[0].id, token, { businessId: business.id }, 404);
  assert.deepEqual((await get('/staff-branches/summary' + qs({ businessId: business.id }), token)).setupDrafts.map(row => row.fullName), ['Chidi Store']);
  // A payout schedule from an older app is accepted but no longer stored as if it did something.
  assert.equal((await prisma.business.findUnique({ where: { id: business.id } })).payoutSchedule, 'DAILY');

  // The legacy Paystack checkout is not mounted unless switched on.
  await post('/payments/paystack/initialize', token, { saleId: saleB.id, email: 'x@example.com' }, 404);
  await post('/payments/paystack/webhook', null, { event: 'charge.success' }, 404);
});

// ---- P3: profit with expenses, reported transactions, edit and delete ----
test('profit never goes blank, net profit subtracts expenses, and expenses can be edited and deleted', async () => {
  const user = await prisma.user.create({ data: { email: 'owner-j-' + suffix + '@example.com', fullName: 'Owner J', passwordHash: 'x' } });
  const owner = tokenFor(user.id);
  const business = await post('/businesses/onboarding', owner, { businessName: 'Test J ' + suffix, branches: [{ name: 'Main' }] });
  const scope = { businessId: business.id, branchId: business.branches[0].id };
  const category = await post('/inventory/categories', owner, { businessId: business.id, name: 'Goods' });
  const product = extra => post('/inventory/products', owner, { ...scope, categoryId: category.id, currentStock: 50, lowStockThreshold: 1, ...extra });
  const costed = await product({ name: 'Costed', sku: 'J-1', sellingPrice: '1000.00', costPrice: '600.00' });
  const uncosted = await product({ name: 'No cost yet', sku: 'J-2', sellingPrice: '500.00' });
  const sell = async (items, extra = {}) => {
    const created = await post('/sales', owner, { ...scope, clientRequestId: randomUUID(), channel: 'CASH', items, ...extra });
    return post('/sales/' + created.id + '/confirm-cash', owner, { cashReceived: true });
  };
  await sell([{ productId: costed.id, quantity: 2 }]);                                   // 2,000 revenue, 1,200 cost
  await sell([{ productId: uncosted.id, quantity: 3 }]);                                 // 1,500 revenue, cost unknown
  await sell([{ productId: costed.id, quantity: 1 }], { discountAmount: '100.00' });     // 900 after discount, 600 cost

  const today = new Date(Date.now() + 3600000).toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() + 3600000 - 86400000).toISOString().slice(0, 10);
  const expense = await post('/expenses', owner, { ...scope, amount: '400.00', category: 'Transport', description: 'Fuel', spentAt: today });
  await post('/expenses', owner, { ...scope, amount: '50.00', category: 'Other', description: 'Yesterday', spentAt: yesterday });
  const profitToday = token => get('/reports/profit-today' + qs(scope), token);
  const summary = (token, from = today, to = today) => get('/reports/summary' + qs({ businessId: business.id, from, to, granularity: 'day' }), token);

  const first = await profitToday(owner);
  // 800 + 300 on the costed items; the three uncosted units are reported, not hidden.
  assert.equal(first.estimatedGrossProfit, '1100.00');
  assert.equal(first.complete, false);
  assert.equal(first.missingCostUnits, 3);
  assert.equal(first.uncostedSales, '1500.00');
  assert.equal(first.expensesToday, '400.00');
  assert.equal(first.estimatedNetProfit, '700.00');
  assert.equal(first.paidSales, 3);
  const report = (await summary(owner)).profit;
  assert.deepEqual(report, { grossProfit: '1100.00', complete: false, missingCostUnits: 3, uncostedSales: '1500.00', expenses: '400.00', netProfit: '700.00' });
  // A range that includes yesterday also includes yesterday's expense.
  assert.equal((await summary(owner, yesterday, today)).profit.expenses, '450.00');

  // Staff: profit needs "View financial overview"; expenses and net profit stay with the owner.
  const member = async (name, permissions) => {
    const person = await prisma.user.create({ data: { email: name + '-' + suffix + '@example.com', fullName: name, passwordHash: 'x' } });
    const role = await prisma.businessRole.create({ data: { businessId: business.id, name, permissions } });
    await prisma.businessMembership.create({ data: { businessId: business.id, userId: person.id, roleId: role.id, branchId: scope.branchId } });
    return tokenFor(person.id);
  };
  const analyst = await member('j-analyst', ['View reports & analytics']);
  const finance = await member('j-finance', ['View reports & analytics', 'View financial overview']);
  assert.equal((await summary(analyst)).profit, null);
  const seen = (await summary(finance)).profit;
  assert.equal(seen.grossProfit, '1100.00');
  assert.equal(seen.expenses, null);
  assert.equal(seen.netProfit, null);
  assert.equal((await profitToday(finance)).expensesToday, null);
  await get('/reports/profit-today' + qs(scope), analyst, 403);

  // Editing and deleting an expense changes net profit accordingly.
  const edit = (token, body, status = 200) => patch('/expenses/' + expense.id + qs({ businessId: business.id }), token, body, status);
  await edit(owner, {}, 400);
  await edit(owner, { amount: '0.00' }, 400);
  await edit(owner, { amount: '12' }, 400);
  await edit(owner, { category: 'Not a category' }, 400);
  await edit(finance, { amount: '1.00' }, 403);
  await patch('/expenses/' + expense.id + qs({ businessId: businessB.id }), b.accessToken, { amount: '1.00' }, 404);
  await edit(owner, { amount: '250.00', description: 'Fuel and oil', category: 'Maintenance' });
  const saved = await prisma.expense.findUnique({ where: { id: expense.id } });
  assert.deepEqual([saved.amount.toString(), saved.description, saved.category], ['250', 'Fuel and oil', 'Maintenance']);
  assert.equal((await profitToday(owner)).estimatedNetProfit, '850.00');
  await del('/expenses/' + expense.id + qs({ businessId: business.id }), finance, undefined, 403);
  await del('/expenses/' + expense.id + qs({ businessId: businessB.id }), b.accessToken, undefined, 404);
  await del('/expenses/' + expense.id + qs({ businessId: business.id }), owner);
  await del('/expenses/' + expense.id + qs({ businessId: business.id }), owner, undefined, 404);
  assert.equal((await profitToday(owner)).estimatedNetProfit, '1100.00');

  // Once every item sold has a cost, the figure is marked complete.
  const other = await prisma.user.create({ data: { email: 'owner-k-' + suffix + '@example.com', fullName: 'Owner K', passwordHash: 'x' } });
  const fresh = await post('/businesses/onboarding', tokenFor(other.id), { businessName: 'Test K ' + suffix, branches: [{ name: 'Main' }] });
  const empty = await get('/reports/profit-today' + qs({ businessId: fresh.id, branchId: fresh.branches[0].id }), tokenFor(other.id));
  assert.deepEqual([empty.estimatedGrossProfit, empty.complete, empty.missingCostUnits, empty.estimatedNetProfit], ['0.00', true, 0, '0.00']);
});

test('customers and categories can be removed safely, and people can edit their own profile', async () => {
  const owner = await ownerAToken();
  await productInA(owner);
  const outsider = await memberOfA('p3-sales-only', ['Manage sales']);

  // Customer: deleting keeps every past sale and the name on its receipt.
  const customer = await post('/customers', owner, { businessId: businessA.id, fullName: 'Amaka Obi', phone: '08031234567' });
  const sold = await post('/sales', owner, { ...scopeA(), clientRequestId: randomUUID(), channel: 'CASH', customerId: customer.id, items: [{ productId: productA.id, quantity: 1 }] });
  await del('/customers/' + customer.id + qs({ businessId: businessA.id }), outsider.token, undefined, 403);
  await del('/customers/' + customer.id + qs({ businessId: businessB.id }), b.accessToken, undefined, 404);
  await del('/customers/' + customer.id + qs({ businessId: businessA.id }), owner);
  await get('/customers/' + customer.id + qs({ businessId: businessA.id }), owner, 404);
  await del('/customers/' + customer.id + qs({ businessId: businessA.id }), owner, undefined, 404);
  const kept = await prisma.sale.findUnique({ where: { id: sold.id } });
  assert.equal(kept.customerId, null);
  assert.equal(kept.customerNameSnapshot, 'Amaka Obi');
  assert.equal((await get('/sales/' + sold.id, owner)).customer, 'Amaka Obi');

  // Category: rename, deactivate, and delete only when no product uses it.
  const used = await prisma.product.findUnique({ where: { id: productA.id }, select: { categoryId: true } });
  const spare = await post('/inventory/categories', owner, { businessId: businessA.id, name: 'Spare ' + suffix });
  const renamed = await patch('/inventory/categories/' + spare.id, owner, { businessId: businessA.id, name: 'Seasonal ' + suffix, description: 'Festive stock' });
  assert.deepEqual([renamed.name, renamed.description, renamed.isActive], ['Seasonal ' + suffix, 'Festive stock', true]);
  await patch('/inventory/categories/' + spare.id, owner, { businessId: businessA.id, name: 'Rules category' }, 409);
  await patch('/inventory/categories/' + spare.id, owner, { businessId: businessA.id }, 400);
  await patch('/inventory/categories/' + spare.id, outsider.token, { businessId: businessA.id, name: 'Nope' }, 403);
  await patch('/inventory/categories/' + spare.id, b.accessToken, { businessId: businessB.id, name: 'Nope' }, 404);
  assert.equal((await patch('/inventory/categories/' + spare.id, owner, { businessId: businessA.id, isActive: false })).isActive, false);
  const refused = await del('/inventory/categories/' + used.categoryId, owner, { businessId: businessA.id }, 409);
  assert.match(refused.message, /1 product uses this category/);
  await del('/inventory/categories/' + spare.id, b.accessToken, { businessId: businessB.id }, 404);
  await del('/inventory/categories/' + spare.id, owner, { businessId: businessA.id });
  assert.equal(await prisma.category.count({ where: { id: spare.id } }), 0);
  assert.equal(await prisma.category.count({ where: { id: used.categoryId } }), 1);

  // Profile: name and phone only. Email and anything else is refused.
  const person = await memberOfA('p3-profile', ['Manage sales']);
  const updated = await patch('/auth/me', person.token, { fullName: '  Grace   Bello ', phone: '+234 803 000 0000' });
  assert.deepEqual([updated.fullName, updated.phone], ['Grace Bello', '+234 803 000 0000']);
  assert.equal((await get('/auth/me', person.token)).fullName, 'Grace Bello');
  assert.equal((await patch('/auth/me', person.token, { phone: '' })).phone, null);
  await patch('/auth/me', person.token, {}, 400);
  await patch('/auth/me', person.token, { phone: '12' }, 400);
  await patch('/auth/me', person.token, { fullName: '   ' }, 400);
  await patch('/auth/me', person.token, { email: 'new@example.com' }, 400);
  await patch('/auth/me', person.token, { isPlatformAdmin: true }, 400);
  await patch('/auth/me', null, { fullName: 'Nobody' }, 401);
});

test('the business can see transactions its staff reported to support', async () => {
  const owner = await ownerAToken();
  await productInA(owner);
  const reporter = await memberOfA('p3-reporter', ['Manage sales', 'View transactions']);
  const blind = await memberOfA('p3-blind', ['Manage sales']);
  const sold = await post('/sales', reporter.token, { ...scopeA(), clientRequestId: randomUUID(), channel: 'CASH', items: [{ productId: productA.id, quantity: 1 }] });
  await post('/sales/' + sold.id + '/confirm-cash', reporter.token, { cashReceived: true });
  await post('/sales/' + sold.id + '/dispute', reporter.token, { reason: 'Incorrect amount', description: 'Customer was charged twice the shelf price.' });
  const list = await get('/sales/disputes' + qs(scopeA()), owner);
  const mine = list.find(row => row.sale.id === sold.id);
  assert.ok(mine);
  assert.deepEqual([mine.reason, mine.description, mine.reportedBy, mine.sale.reference], ['Incorrect amount', 'Customer was charged twice the shelf price.', reporter.user.fullName, sold.reference]);
  assert.equal(list.some(row => row.sale.id === saleB.id), false);
  await get('/sales/disputes' + qs(scopeA()), blind.token, 403);
  await get('/sales/disputes' + qs(scopeA()), b.accessToken, 403);
});

test('a cashier can page back through their own sales beyond the newest 100', async () => {
  const owner = await ownerAToken();
  await productInA(owner);
  const cashier = await memberOfA('paging-cashier', ['Manage sales']);
  const newest = await sale(cashier.token);
  // 104 older sales written straight to the database: the limit under test is
  // the list's, not the checkout's.
  const old = Date.now() - 86_400_000;
  await prisma.sale.createMany({ data: Array.from({ length: 104 }, (_, index) => ({
    reference: 'PAGE-' + randomUUID(), businessId: businessA.id, branchId: branchA.id, cashierId: cashier.user.id,
    status: 'PAID', subtotal: '10.00', total: '10.00', createdAt: new Date(old - index * 1000),
  })) });
  const first = await get('/sales/mine' + qs(scopeA()), cashier.token);
  const second = await get('/sales/mine' + qs({ ...scopeA(), page: 2 }), cashier.token);
  const third = await get('/sales/mine' + qs({ ...scopeA(), page: 3 }), cashier.token);
  assert.equal(first.length, 100);
  assert.equal(first[0].id, newest.id);
  assert.equal(second.length, 5);
  assert.equal(third.length, 0);
  assert.equal(new Set([...first, ...second].map(row => row.id)).size, 105);
  await get('/sales/mine' + qs({ ...scopeA(), page: 0 }), cashier.token, 400);
  // Another cashier's list is unaffected.
  const other = await memberOfA('paging-other', ['Manage sales']);
  assert.equal((await get('/sales/mine' + qs(scopeA()), other.token)).length, 0);
});

test('products can carry an optional expiry date, and impossible dates are refused', async () => {
  const owner = await ownerAToken();
  const category = await post('/inventory/categories', owner, { businessId: businessA.id, name: 'Expiry category' });
  const base = { ...scopeA(), categoryId: category.id, sellingPrice: '500.00', currentStock: 20, lowStockThreshold: 5 };
  const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  const dated = await post('/inventory/products', owner, { ...base, name: 'Syrup', sku: 'EXP-1', expiryDate: soon });
  const plain = await post('/inventory/products', owner, { ...base, name: 'Bandage', sku: 'EXP-2' });
  await post('/inventory/products', owner, { ...base, name: 'Bad date', sku: 'EXP-3', expiryDate: '2027-02-31' }, 400);
  await post('/inventory/products', owner, { ...base, name: 'Bad format', sku: 'EXP-4', expiryDate: '31/12/2027' }, 400);
  const find = async id => (await get('/inventory/products' + qs(scopeA()), owner)).find(product => product.id === id);
  assert.equal((await find(dated.id)).expiryDate, soon);
  assert.equal((await find(plain.id)).expiryDate, null);

  // It shows in the alerts list because it expires within 30 days.
  const alerts = await get('/inventory/alerts' + qs(scopeA()), owner);
  const entry = alerts.expiring.find(product => product.id === dated.id);
  assert.equal(entry.expiryDate, soon);
  assert.ok(entry.daysLeft >= 9 && entry.daysLeft <= 10);
  assert.equal(alerts.expiring.some(product => product.id === plain.id), false);

  // Editing without the field leaves it alone; an empty string clears it.
  const edit = { ...scopeA(), categoryId: category.id, name: 'Syrup', sku: 'EXP-1', sellingPrice: '500.00', lowStockThreshold: 5 };
  await patch('/inventory/products/' + dated.id, owner, edit);
  assert.equal((await find(dated.id)).expiryDate, soon);
  await patch('/inventory/products/' + dated.id, owner, { ...edit, expiryDate: '2030-01-15' });
  assert.equal((await find(dated.id)).expiryDate, '2030-01-15');
  await patch('/inventory/products/' + dated.id, owner, { ...edit, expiryDate: '' });
  assert.equal((await find(dated.id)).expiryDate, null);
  // Another business cannot read these alerts.
  await get('/inventory/alerts' + qs(scopeA()), b.accessToken, 403);
});

test('the owner is alerted once when a sale takes a product to its low-stock level, and again after a restock', async () => {
  const owner = await ownerAToken();
  const { onLowStock } = require('../src/inventory/low-stock-alerts');
  const events = [];
  onLowStock(async event => { events.push(event); });
  const category = await post('/inventory/categories', owner, { businessId: businessA.id, name: 'Alert category' });
  const product = await post('/inventory/products', owner, { ...scopeA(), categoryId: category.id, name: 'Heinz', sku: 'ALERT-1', sellingPrice: '3000.00', costPrice: '2000.00', currentStock: 7, lowStockThreshold: 5 });
  const stamp = async () => (await prisma.stockBalance.findUnique({ where: { productId_branchId: { productId: product.id, branchId: branchA.id } } })).lowStockNotifiedAt;
  const sell = async quantity => {
    const created = await post('/sales', owner, { ...scopeA(), clientRequestId: randomUUID(), channel: 'CASH', items: [{ productId: product.id, quantity }] });
    await post('/sales/' + created.id + '/confirm-cash', owner, { cashReceived: true });
  };
  const mine = () => events.filter(event => event.items.some(item => item.productId === product.id));

  await sell(1); // 7 -> 6: still above the level of 5
  assert.equal(await stamp(), null);
  assert.equal(mine().length, 0);

  await sell(1); // 6 -> 5: reaches the level
  assert.ok(await stamp());
  assert.equal(mine().length, 1);
  assert.deepEqual({ ...mine()[0].items[0] }, { productId: product.id, name: 'Heinz', sku: 'ALERT-1', stock: 5, threshold: 5 });
  assert.equal(mine()[0].branchId, branchA.id);

  await sell(2); // 5 -> 3: already told, no second alert
  assert.equal(mine().length, 1);
  const alerts = await get('/inventory/alerts' + qs(scopeA()), owner);
  assert.equal(alerts.lowStock.find(item => item.id === product.id).stock, 3);
  assert.ok(alerts.lowStockCount >= 1);

  // Restocking above the level clears the mark, so the next drop alerts again.
  await post('/inventory/products/' + product.id + '/restock', owner, { ...scopeA(), quantity: 10 });
  assert.equal(await stamp(), null);
  assert.equal((await get('/inventory/alerts' + qs(scopeA()), owner)).lowStock.some(item => item.id === product.id), false);
  // With email set up, that alert is also emailed to the owner (the mail server is replaced by a recorder).
  const mailer = require('nodemailer');
  const realTransport = mailer.createTransport;
  const sent = [];
  mailer.createTransport = () => ({ sendMail: async mail => { sent.push(mail); return { accepted: [mail.to] }; } });
  Object.assign(process.env, { SMTP_HOST: 'smtp.example.com', SMTP_PORT: '465', SMTP_USER: 'alerts@example.com', SMTP_PASSWORD: 'x', SMTP_FROM: 'alerts@example.com' });
  try {
    await sell(8); // 13 -> 5
    assert.equal(mine().length, 2);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'owner-a-' + suffix + '@example.com');
    assert.match(sent[0].subject, /Low stock at .*: Heinz/);
    assert.match(sent[0].text, /Heinz \(ALERT-1\): 5 left, alert level 5/);
    // Switched off by the owner: the in-app alert still happens, the email does not.
    await patch('/businesses/' + businessA.id + '/settings', owner, { lowStockEmails: false });
    await post('/inventory/products/' + product.id + '/restock', owner, { ...scopeA(), quantity: 10 });
    await sell(10); // 15 -> 5
    assert.equal(mine().length, 3);
    assert.equal(sent.length, 1);
  } finally {
    mailer.createTransport = realTransport;
    for (const key of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM']) delete process.env[key];
  }

  // The email switch is the owner's alone, and is returned with the settings.
  const manager = await memberOfA('alert-manager', ['Manage business settings']);
  await patch('/businesses/' + businessA.id + '/settings', manager.token, { lowStockEmails: false }, 403);
  await patch('/businesses/' + businessA.id + '/settings', owner, { lowStockEmails: false });
  assert.equal((await get('/businesses/' + businessA.id + '/settings', owner)).lowStockEmails, false);
  await patch('/businesses/' + businessA.id + '/settings', owner, { lowStockEmails: true });
});

test('bulk product upload saves good rows, reports bad ones by row, and never changes existing products', async () => {
  const owner = await ownerAToken();
  await productInA(owner); // existing SKU RULES-1
  const tag = randomUUID().slice(0, 6);
  const rows = [
    { name: 'Milk 1L', sku: 'BULK-1-' + tag, category: 'Bulk Dairy', sellingPrice: '1,500.00', costPrice: '₦1200', currentStock: '24', lowStockThreshold: '6', barcode: '61500' + tag, expiryDate: '2027-03-31' },
    { name: 'Butter', sku: 'BULK-2-' + tag, category: 'bulk dairy', sellingPrice: 900, currentStock: 3 },           // numbers, defaults, same category in other case
    { name: '', sku: 'BULK-3-' + tag, category: 'Bulk Dairy', sellingPrice: '100' },                                   // no name
    { name: 'Cheese', sku: 'BULK-4-' + tag, category: 'Bulk Dairy', sellingPrice: 'twelve' },                          // bad price
    { name: 'Copy', sku: 'bulk-1-' + tag, category: 'Bulk Dairy', sellingPrice: '10' },                                // SKU repeated in the file
    { name: 'Existing', sku: 'RULES-1', category: 'Bulk Dairy', sellingPrice: '10' },                                  // SKU already in the business
    { name: 'Yoghurt', sku: 'BULK-5-' + tag, category: 'Bulk Dairy', sellingPrice: '700', expiryDate: '2027-02-31' },  // impossible date
    { name: 'Same barcode', sku: 'BULK-6-' + tag, category: 'Bulk Dairy', sellingPrice: '700', barcode: '61500' + tag }, // barcode used by row 0
  ];
  const before = await get('/inventory/products' + qs(scopeA()), owner);
  const result = await post('/inventory/products/bulk', owner, { ...scopeA(), rows });
  assert.equal(result.created, 2);
  assert.equal(result.failed, 6);
  assert.equal(result.createdCategories, 1);
  assert.deepEqual(result.results.map(row => row.status), ['created', 'created', 'error', 'error', 'error', 'error', 'error', 'error']);
  assert.match(result.results[2].message, /name is missing/);
  assert.match(result.results[3].message, /Selling price/);
  assert.match(result.results[4].message, /more than once/);
  assert.match(result.results[5].message, /already exists/);
  assert.match(result.results[6].message, /real date/);
  assert.match(result.results[7].message, /already exists/);

  const after = await get('/inventory/products' + qs(scopeA()), owner);
  assert.equal(after.length, before.length + 2);
  const milk = after.find(product => product.sku === 'BULK-1-' + tag);
  assert.deepEqual([milk.price, milk.costPrice, milk.stock, milk.lowStockThreshold, milk.expiryDate, milk.category],
    ['1500', '1200', 24, 6, '2027-03-31', 'Bulk Dairy']);
  const butter = after.find(product => product.sku === 'BULK-2-' + tag);
  assert.deepEqual([butter.price, butter.stock, butter.lowStockThreshold, butter.category], ['900', 3, 5, 'Bulk Dairy']);
  // The existing product was not touched.
  const existing = after.find(product => product.sku === 'RULES-1');
  assert.equal(existing.name, before.find(product => product.sku === 'RULES-1').name);
  // Stock arrived with an audit entry.
  const movement = await prisma.stockMovement.findFirst({ where: { productId: milk.id } });
  assert.deepEqual([movement.delta, movement.reason, movement.note], [24, 'INITIAL_STOCK', 'Bulk upload']);

  // Owner only, own business only, at most 100 rows.
  const stocker = await memberOfA('bulk-stocker', ['Manage products & inventory']);
  await post('/inventory/products/bulk', stocker.token, { ...scopeA(), rows: [rows[0]] }, 403);
  await post('/inventory/products/bulk', b.accessToken, { ...scopeA(), rows: [rows[0]] }, 403);
  await post('/inventory/products/bulk', owner, { ...scopeA(), rows: Array.from({ length: 101 }, () => rows[0]) }, 400);
  await post('/inventory/products/bulk', owner, { ...scopeA(), rows: [] }, 400);
});

test('product photos: upload, replace, serve to members only, and remove', async () => {
  const owner = await ownerAToken();
  const { useProductImageStore } = require('../src/inventory/product-images');
  const files = new Map();
  useProductImageStore({
    save: async (name, bytes) => { files.set(name, bytes); },
    read: async name => { if (!files.has(name)) throw new Error('missing'); return files.get(name); },
    remove: async name => { files.delete(name); },
  });
  try {
    const category = await post('/inventory/categories', owner, { businessId: businessA.id, name: 'Photo category' });
    const product = await post('/inventory/products', owner, { ...scopeA(), categoryId: category.id, name: 'Photo product', sku: 'PHOTO-1', sellingPrice: '100.00', currentStock: 3, lowStockThreshold: 1 });
    const path = '/inventory/products/' + product.id + '/image';
    const upload = async (token, bytes, expected = 201, scope = scopeA()) => {
      const form = new FormData();
      form.append('file', new Blob([bytes], { type: 'image/png' }), 'photo.png');
      const res = await fetch(origin + '/api/v1' + path + qs(scope), { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: form });
      assert.equal(res.status, expected);
      return res.json().catch(() => null);
    };
    const fetchImage = token => fetch(origin + '/api/v1' + path + '?businessId=' + businessA.id, { headers: { Authorization: 'Bearer ' + token } });
    const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(64, 1)]);
    const jpeg = Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.alloc(64, 2)]);
    const listed = async () => (await get('/inventory/products' + qs(scopeA()), owner)).find(item => item.id === product.id);

    assert.equal((await listed()).imageVersion, null);
    assert.equal((await fetchImage(owner)).status, 404);

    const first = await upload(owner, png);
    assert.ok(first.imageVersion);
    assert.equal((await listed()).imageVersion, first.imageVersion);
    assert.equal(files.size, 1);
    const served = await fetchImage(owner);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get('content-type'), 'image/png');
    assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
    assert.match(served.headers.get('cache-control'), /private/);
    assert.deepEqual(Buffer.from(await served.arrayBuffer()), png);
    // The sales catalogue tells the selling screens there is a photo.
    const catalogue = await get('/sales/catalog' + qs(scopeA()), owner);
    assert.equal(catalogue.find(item => item.id === product.id).imageVersion, first.imageVersion);

    // A cashier can see it but not change it; another business can do neither.
    const cashier = await memberOfA('photo-cashier', ['Manage sales']);
    assert.equal((await fetchImage(cashier.token)).status, 200);
    await upload(cashier.token, png, 403);
    assert.equal((await fetchImage(b.accessToken)).status, 403);
    await upload(b.accessToken, png, 403);
    assert.equal((await fetch(origin + '/api/v1' + path + '?businessId=' + businessA.id)).status, 401);

    // Replacing stores the new file and drops the old one; the type comes from the bytes, not the name.
    await new Promise(resolve => setTimeout(resolve, 5));
    const second = await upload(owner, jpeg);
    assert.notEqual(second.imageVersion, first.imageVersion);
    assert.equal(files.size, 1);
    assert.equal((await fetchImage(owner)).headers.get('content-type'), 'image/jpeg');

    // Not an image, empty, or over 1 MB: refused, and the current photo stays.
    await upload(owner, Buffer.from('<script>alert(1)</script>'), 400);
    await upload(owner, Buffer.alloc(0), 400);
    await upload(owner, Buffer.concat([png, Buffer.alloc(1024 * 1024)]), 413);
    assert.equal((await listed()).imageVersion, second.imageVersion);

    await del(path + qs(scopeA()), cashier.token, undefined, 403);
    await del(path + qs(scopeA()), owner);
    assert.equal((await listed()).imageVersion, null);
    assert.equal(files.size, 0);
    assert.equal((await fetchImage(owner)).status, 404);
  } finally { useProductImageStore(null); }
});

test('low-stock push notifications go to the owner\'s registered phones only', async () => {
  const owner = await ownerAToken();
  const token = name => 'ExponentPushToken[' + (name + suffix.replace(/-/g, '')).slice(0, 30) + ']';
  const ownerPhone = token('ownerphone'), cashierPhone = token('cashierphone'), deadPhone = token('deadphone'), otherPhone = token('otherbiz');
  const cashier = await memberOfA('push-cashier', ['Manage sales']);

  // Registration: members only, real-looking tokens only.
  await post('/notifications/devices', owner, { token: ownerPhone, platform: 'android', businessId: businessA.id });
  await post('/notifications/devices', owner, { token: deadPhone, platform: 'ios', businessId: businessA.id });
  await post('/notifications/devices', cashier.token, { token: cashierPhone, platform: 'android', businessId: businessA.id });
  await post('/notifications/devices', b.accessToken, { token: otherPhone, platform: 'ios', businessId: businessB.id });
  await post('/notifications/devices', b.accessToken, { token: token('intruder'), platform: 'ios', businessId: businessA.id }, 403);
  await post('/notifications/devices', owner, { token: 'not-a-token', platform: 'android', businessId: businessA.id }, 400);
  await post('/notifications/devices', owner, { token: ownerPhone, platform: 'windows', businessId: businessA.id }, 400);
  await post('/notifications/devices', null, { token: ownerPhone, platform: 'android', businessId: businessA.id }, 401);
  // Registering the same phone again does not duplicate it.
  await post('/notifications/devices', owner, { token: ownerPhone, platform: 'android', businessId: businessA.id });
  assert.equal(await prisma.pushDevice.count({ where: { token: ownerPhone } }), 1);

  // The push service is replaced by a recorder; every other request goes through untouched.
  const realFetch = globalThis.fetch;
  const pushes = [];
  globalThis.fetch = async (input, init) => {
    if (String(input).startsWith('https://exp.host/')) {
      const messages = JSON.parse(init.body);
      pushes.push(messages);
      return new Response(JSON.stringify({ data: messages.map(message => message.to === deadPhone
        ? { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } } : { status: 'ok', id: randomUUID() }) }),
        { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return realFetch(input, init);
  };
  try {
    const category = await post('/inventory/categories', owner, { businessId: businessA.id, name: 'Push category' });
    const product = await post('/inventory/products', owner, { ...scopeA(), categoryId: category.id, name: 'Indomie', sku: 'PUSH-1', sellingPrice: '300.00', currentStock: 6, lowStockThreshold: 5 });
    const sell = async () => {
      const created = await post('/sales', owner, { ...scopeA(), clientRequestId: randomUUID(), channel: 'CASH', items: [{ productId: product.id, quantity: 1 }] });
      await post('/sales/' + created.id + '/confirm-cash', owner, { cashReceived: true });
    };
    await sell(); // 6 -> 5: reaches the level
    assert.equal(pushes.length, 1);
    const sentTo = pushes[0].map(message => message.to).sort();
    assert.deepEqual(sentTo, [deadPhone, ownerPhone].sort());   // not the cashier's phone, not the other business
    const message = pushes[0].find(item => item.to === ownerPhone);
    assert.equal(message.title, 'Low stock: Indomie');
    assert.match(message.body, /^5 left in .+\. Time to restock\.$/);
    assert.deepEqual(message.data, { type: 'low-stock', businessId: businessA.id, branchId: branchA.id });
    assert.equal(message.channelId, 'stock');
    // The phone the push service says is gone has been forgotten.
    assert.equal(await prisma.pushDevice.count({ where: { token: deadPhone } }), 0);
    assert.equal(await prisma.pushDevice.count({ where: { token: ownerPhone } }), 1);

    await sell(); // 5 -> 4: already told, no second push
    assert.equal(pushes.length, 1);

    // Sign-out: only the person a phone is registered to can remove it.
    assert.deepEqual(await del('/notifications/devices', cashier.token, { token: ownerPhone }), { removed: false });
    assert.deepEqual(await del('/notifications/devices', owner, { token: ownerPhone }), { removed: true });
    await post('/inventory/products/' + product.id + '/restock', owner, { ...scopeA(), quantity: 10 });
    for (let i = 0; i < 9; i++) await sell(); // 14 -> 5 again, but no phone is registered now
    assert.equal(pushes.length, 1);
  } finally { globalThis.fetch = realFetch; }
});

test('referrals: an owner gets a code, sign-ups with it are attributed, and only confirmed payments count as subscribed', async () => {
  const owner = await ownerAToken();
  const { hash } = require('bcryptjs');
  const newOwner = async name => {
    const user = await prisma.user.create({ data: { email: name + '-' + suffix + '@example.com', fullName: name, passwordHash: await hash(password, 4) } });
    return tokenFor(user.id);
  };

  // The code is created on first view and stays the same afterwards.
  const first = await get('/businesses/' + businessA.id + '/referrals', owner);
  assert.match(first.code, /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
  assert.deepEqual({ signedUp: first.signedUp, subscribed: first.subscribed, referrals: first.referrals }, { signedUp: 0, subscribed: 0, referrals: [] });
  assert.equal((await get('/businesses/' + businessA.id + '/referrals', owner)).code, first.code);

  // Owner only, own business only, signed in only.
  const cashier = await memberOfA('referral-cashier', ['Manage sales']);
  await get('/businesses/' + businessA.id + '/referrals', cashier.token, 403);
  await get('/businesses/' + businessA.id + '/referrals', b.accessToken, 403);
  await get('/businesses/' + businessA.id + '/referrals', null, 401);

  // A new business that signs up with the code (typed in lower case, with spaces) is attributed.
  const referredToken = await newOwner('referred-owner');
  const referred = await post('/businesses/onboarding', referredToken,
    { businessName: 'Referred Shop ' + suffix, branches: [{ name: 'Main' }], referralCode: '  ' + first.code.toLowerCase() + ' ' });
  assert.equal((await prisma.business.findUnique({ where: { id: referred.id } })).referredByBusinessId, businessA.id);

  // A wrong code never blocks setup and attributes nothing.
  const strangerToken = await newOwner('unreferred-owner');
  const stranger = await post('/businesses/onboarding', strangerToken,
    { businessName: 'Unreferred Shop ' + suffix, branches: [{ name: 'Main' }], referralCode: 'NOTACODE' });
  assert.equal((await prisma.business.findUnique({ where: { id: stranger.id } })).referredByBusinessId, null);
  const junk = await post('/businesses/onboarding', await newOwner('junk-code-owner'),
    { businessName: 'Junk Code Shop ' + suffix, branches: [{ name: 'Main' }], referralCode: "x' OR 1=1 --" });
  assert.equal((await prisma.business.findUnique({ where: { id: junk.id } })).referredByBusinessId, null);

  // People cannot refer a second business of their own.
  const own = await post('/businesses/onboarding', owner,
    { businessName: 'Own Second Shop ' + suffix, branches: [{ name: 'Main' }], referralCode: first.code });
  assert.equal((await prisma.business.findUnique({ where: { id: own.id } })).referredByBusinessId, null);

  let view = await get('/businesses/' + businessA.id + '/referrals', owner);
  assert.equal(view.signedUp, 1);
  assert.equal(view.subscribed, 0);
  assert.deepEqual(Object.keys(view.referrals[0]).sort(), ['businessName', 'firstPaidAt', 'joinedAt', 'subscribed']); // no ids, emails or amounts
  assert.equal(view.referrals[0].businessName, 'Referred Shop ' + suffix);
  assert.equal(view.referrals[0].subscribed, false);

  // An unpaid invoice does not count; a confirmed payment does.
  const charge = status => prisma.subscriptionCharge.create({ data: {
    businessId: referred.id, planCode: 'starter_quarterly', planName: 'Starter · Quarterly', durationDays: 90, amountKobo: 540000,
    reference: 'KSB-' + randomUUID(), status, gatewayDomain: 'test', gatewayProvider: 'MONNIFY',
    ...(status === 'SUCCEEDED' ? { confirmedAt: new Date(), periodStart: new Date(), periodEnd: new Date(Date.now() + 90 * 86400000) } : {}),
  } });
  await charge('PENDING');
  assert.equal((await get('/businesses/' + businessA.id + '/referrals', owner)).subscribed, 0);
  await charge('SUCCEEDED');
  view = await get('/businesses/' + businessA.id + '/referrals', owner);
  assert.equal(view.subscribed, 1);
  assert.equal(view.referrals[0].subscribed, true);
  assert.ok(view.referrals[0].firstPaidAt);

  // The referred business sees only its own (empty) referral list, with its own code.
  const theirs = await get('/businesses/' + referred.id + '/referrals', referredToken);
  assert.notEqual(theirs.code, first.code);
  assert.equal(theirs.signedUp, 0);
});

test('rate limits: signed-in routes count per person, public routes still count per address', async () => {
  // Everyone in a shop shares one internet address. Two fresh people from the
  // same address must each get their own allowance on signed-in routes.
  const { hash } = require('bcryptjs');
  const person = async name => {
    const user = await prisma.user.create({ data: { email: name + '-' + suffix + '@example.com', fullName: name, passwordHash: await hash(password, 4) } });
    return tokenFor(user.id);
  };
  const first = await person('till-one'), second = await person('till-two');
  // Any signed-in route on the default allowance (60 a minute) will do.
  const mine = token => request('/support/my-thread', { token });
  const statuses = [];
  for (let i = 0; i < 61; i++) statuses.push((await mine(first)).status);
  assert.equal(statuses.slice(0, 60).every(status => status === 200), true, 'the first 60 calls in a minute are served');
  assert.equal(statuses[60], 429, 'the 61st call in the same minute is refused');
  assert.equal((await mine(second)).status, 200, 'a second person at the same address is not affected');

  // A made-up or tampered token gets no allowance of its own: it is counted by
  // address like any signed-out caller (and is then refused as not signed in).
  assert.equal((await mine(first.slice(0, -3) + 'abc')).status, 401);

  // Sign-in stays limited per address even when valid tokens are attached,
  // so a signed-in person gets no extra password guesses.
  const guesses = [];
  for (let i = 0; i < 12; i++) {
    const response = await fetch(origin + '/api/v1/auth/login', { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (i % 2 ? first : second) },
      body: JSON.stringify({ email: 'nobody-' + suffix + '@example.com', password: 'Wrong-password-123!' }) });
    guesses.push(response.status);
  }
  assert.equal(guesses.includes(429), true, 'sign-in attempts are cut off for the address: ' + guesses.join(','));
  assert.equal(guesses.slice(-1)[0], 429);
});

test('admin panel: roles are enforced, plan changes need a reason, are logged, and never alter what a business already paid for', async () => {
  const { hash } = require('bcryptjs');
  const admin = async (name, role) => {
    const user = await prisma.user.create({ data: { email: name + '-' + suffix + '@example.com', fullName: name, passwordHash: await hash(password, 4),
      ...(role ? { adminRole: role, isPlatformAdmin: true } : {}) } });
    return role ? passTwoStep(user.id, tokenFor(user.id)) : tokenFor(user.id);
  };
  const support = await admin('admin-support', 'SUPPORT'), finance = await admin('admin-finance', 'FINANCE'), nobody = await admin('not-an-admin', null);
  const owner = await ownerAToken();
  const put = (token, body, status = 200) => expectStatus('/admin/plans', { method: 'PATCH', token, body }, status);

  // Who may see and change what
  await get('/admin/me', null, 401);
  for (const token of [nobody, owner]) {
    await get('/admin/me', token, 403); await get('/admin/plans', token, 403); await get('/admin/audit-log', token, 403);
  }
  assert.deepEqual((await get('/admin/me', support)).role, 'SUPPORT');
  const seen = await get('/admin/plans', support);
  assert.equal(seen.canChange, false);
  assert.deepEqual(seen.tiers.map(tier => tier.code), ['free', 'starter', 'growth', 'business', 'enterprise']);
  assert.equal(seen.plans.length, 12);

  const original = await get('/admin/plans', finance);
  assert.equal(original.canChange, true);
  const edit = (base, change) => ({ version: base.version, reason: 'Security test change', quarterlyDiscountPercent: base.quarterlyDiscountPercent,
    annualDiscountPercent: base.annualDiscountPercent, tiers: JSON.parse(JSON.stringify(base.tiers)), ...change });
  const withTier = (base, code, values) => { const body = edit(base, {}); Object.assign(body.tiers.find(tier => tier.code === code), values); return body; };
  const restore = async () => {
    const now = await get('/admin/plans', finance);
    const back = { ...edit(now, { quarterlyDiscountPercent: original.quarterlyDiscountPercent, annualDiscountPercent: original.annualDiscountPercent }), tiers: original.tiers, reason: 'Security test: restore' };
    const result = await request('/admin/plans', { method: 'PATCH', token: finance, body: back });
    assert.ok(result.status === 200 || (result.status === 400 && /Nothing was changed/.test(result.data.message)), 'restore failed: ' + JSON.stringify(result.data));
  };

  try {
    // A support admin can look but not change; outsiders cannot change either.
    await put(support, withTier(original, 'starter', { monthlyKobo: 250000 }), 403);
    await put(owner, withTier(original, 'starter', { monthlyKobo: 250000 }), 403);

    // Rules, each answered in plain words
    const refused = async (body, pattern) => { const result = await put(finance, body, 400); assert.match(String(result.message), pattern); };
    await refused({ ...withTier(original, 'starter', { monthlyKobo: 250000 }), reason: 'no' }, /Give a reason/);
    await refused(withTier(original, 'starter', { monthlyKobo: 250050 }), /whole number of naira/);
    await refused(withTier(original, 'starter', { monthlyKobo: 5 }), /monthly price must be between/);
    await refused(withTier(original, 'growth', { monthlyKobo: original.tiers.find(tier => tier.code === 'starter').monthlyKobo }), /must cost more than/);
    await refused(withTier(original, 'free', { monthlyKobo: 100000 }), /free plan cannot have a price/);
    await refused(withTier(original, 'business', { maxStaff: 0 }), /staff must be a whole number/);
    await refused(edit(original, {}), /Nothing was changed/);
    await put(finance, edit(original, { quarterlyDiscountPercent: 95 }), 400);

    // A business has already paid for Growth on today's terms.
    const growth = original.tiers.find(tier => tier.code === 'growth');
    const bought = { maxBranches: growth.maxBranches, maxStaff: growth.maxStaff, ownerIncluded: growth.ownerIncluded, features: growth.features };
    await prisma.subscriptionCharge.create({ data: {
      businessId: businessA.id, planCode: 'growth_quarterly', planName: 'Growth · Quarterly', durationDays: 90, amountKobo: 1350000,
      reference: 'KSB-' + randomUUID(), status: 'SUCCEEDED', gatewayDomain: 'test', gatewayProvider: 'MONNIFY', entitlement: bought,
      confirmedAt: new Date(), periodStart: new Date(Date.now() - 86400000), periodEnd: new Date(Date.now() + 80 * 86400000),
    } });

    // The change: Starter up to 2,500 naira, quarterly discount down to 5%, Growth cut to 1 branch and 4 staff without data export.
    const body = withTier(original, 'starter', { monthlyKobo: 250000 });
    Object.assign(body.tiers.find(tier => tier.code === 'growth'), { maxBranches: 1, maxStaff: 4, features: { ...growth.features, dataExport: false } });
    body.quarterlyDiscountPercent = 5;
    body.reason = 'January price review';
    const changed = await put(finance, body);
    assert.equal(changed.changes.some(line => /Starter price ₦2,000 to ₦2,500 a month/.test(line)), true, changed.changes.join(' | '));
    assert.equal(changed.changes.some(line => /Quarterly discount 10% to 5%/.test(line)), true);
    assert.equal(changed.changes.some(line => /Growth no longer includes data export/.test(line)), true);
    assert.deepEqual(changed.plans.filter(plan => plan.tier === 'starter').map(plan => plan.amountKobo), [250000, 712500, 2400000]);

    // Saving from the old page is refused rather than silently overwriting.
    assert.match(String((await put(finance, withTier(original, 'starter', { monthlyKobo: 300000 }), 409)).message), /changed by someone else/);

    // Businesses now see the new prices on sale...
    const billing = await get('/billing/status?businessId=' + businessA.id, owner);
    assert.equal(billing.plans.find(plan => plan.code === 'starter_monthly').amountKobo, 250000);
    assert.equal(billing.plans.find(plan => plan.code === 'starter_quarterly').amountKobo, 712500);
    assert.equal(billing.plans.find(plan => plan.code === 'growth_monthly').entitlement.maxStaff, 4);
    // ...but the business that already paid for Growth keeps what it bought.
    assert.deepEqual([billing.entitlement.tier, billing.entitlement.maxBranches, billing.entitlement.maxStaff, billing.entitlement.features.dataExport],
      ['growth', growth.maxBranches, growth.maxStaff, true]);

    // The change is in the admin log with who, what and why.
    const log = await get('/admin/audit-log?limit=5', support);
    const entry = log.find(item => item.action === 'plans.update' && item.reason === 'January price review');
    assert.ok(entry, 'the plan change is logged');
    assert.match(entry.adminEmail, /^admin-finance-/);
    assert.match(entry.summary, /Starter price ₦2,000 to ₦2,500 a month/);
    const stored = await prisma.adminAuditLog.findUnique({ where: { id: entry.id } });
    assert.equal(stored.before.tiers.find(tier => tier.code === 'starter').monthlyKobo, 200000);
    assert.equal(stored.after.tiers.find(tier => tier.code === 'starter').monthlyKobo, 250000);
  } finally {
    await restore();
    await prisma.subscriptionCharge.deleteMany({ where: { businessId: businessA.id, planCode: 'growth_quarterly', gatewayDomain: 'test' } });
  }
  assert.equal((await get('/admin/plans', finance)).tiers.find(tier => tier.code === 'starter').monthlyKobo, 200000);
});

test('admin panel: the first super admin is appointed once from KASSA_BOOTSTRAP_ADMIN_EMAIL, and only when there is none', async () => {
  const { AdminService } = require('../src/admin/admin.service');
  const service = app.get(AdminService);
  const supers = () => prisma.user.findMany({ where: { adminRole: 'SUPER' }, select: { id: true } });
  const setAside = await supers();   // any left by other runs; put back at the end
  const kept = process.env.KASSA_BOOTSTRAP_ADMIN_EMAIL;
  try {
    await prisma.user.updateMany({ where: { id: { in: setAside.map(user => user.id) } }, data: { adminRole: 'FINANCE' } });

    delete process.env.KASSA_BOOTSTRAP_ADMIN_EMAIL;
    await service.onModuleInit();
    assert.equal((await supers()).length, 0, 'nothing happens without the setting');

    process.env.KASSA_BOOTSTRAP_ADMIN_EMAIL = 'nobody-' + suffix + '@example.com';
    await service.onModuleInit();
    assert.equal((await supers()).length, 0, 'an unknown email appoints nobody and creates no account');
    assert.equal(await prisma.user.count({ where: { email: 'nobody-' + suffix + '@example.com' } }), 0);

    process.env.KASSA_BOOTSTRAP_ADMIN_EMAIL = '  ' + b.user.email.toUpperCase() + ' ';
    await service.onModuleInit();
    assert.deepEqual((await supers()).map(user => user.id), [b.user.id]);
    assert.equal((await prisma.user.findUnique({ where: { id: b.user.id } })).isPlatformAdmin, true);
    assert.equal((await get('/admin/me', b.accessToken)).role, 'SUPER');
    assert.equal(await prisma.adminAuditLog.count({ where: { action: 'admins.bootstrap', targetId: b.user.id } }), 1);

    // Once a super admin exists the setting does nothing, whoever it names.
    process.env.KASSA_BOOTSTRAP_ADMIN_EMAIL = a.user.email;
    await service.onModuleInit();
    assert.deepEqual((await supers()).map(user => user.id), [b.user.id]);
    assert.equal(await prisma.adminAuditLog.count({ where: { action: 'admins.bootstrap', targetId: { in: [a.user.id, b.user.id] } } }), 1);
  } finally {
    if (kept === undefined) delete process.env.KASSA_BOOTSTRAP_ADMIN_EMAIL; else process.env.KASSA_BOOTSTRAP_ADMIN_EMAIL = kept;
    await prisma.user.update({ where: { id: b.user.id }, data: { adminRole: null, isPlatformAdmin: false } });
    await prisma.user.updateMany({ where: { id: { in: setAside.map(user => user.id) } }, data: { adminRole: 'SUPER' } });
  }
});

test('public price list: readable without signing in and holds nothing about any business', async () => {
  const list = await get('/public/plans', null);
  assert.deepEqual(Object.keys(list).sort(), ['cycles', 'free', 'tiers']);
  assert.deepEqual(list.tiers.map(tier => tier.code), ['starter', 'growth', 'business', 'enterprise']);
  assert.deepEqual(list.cycles.map(cycle => [cycle.code, cycle.months, cycle.durationDays]), [['monthly', 1, 30], ['quarterly', 3, 90], ['annual', 12, 365]]);
  assert.deepEqual(Object.keys(list.tiers[0]).sort(), ['code', 'features', 'maxBranches', 'maxStaff', 'monthlyKobo', 'name', 'ownerIncluded']);
  assert.equal(list.free.monthlyKobo, 0);
});

test('admin panel: businesses can be found, and a plan is granted or extended by hand without cutting short what a business has', async () => {
  const { hash } = require('bcryptjs');
  const admin = async (name, role) => {
    const user = await prisma.user.create({ data: { email: name + '-' + suffix + '@example.com', fullName: name, passwordHash: await hash(password, 4), adminRole: role, isPlatformAdmin: true } });
    return passTwoStep(user.id, tokenFor(user.id));
  };
  const support = await admin('grant-support', 'SUPPORT'), finance = await admin('grant-finance', 'FINANCE');
  const owner = await ownerAToken();
  const grant = (token, businessId, body, status = 200) => expectStatus('/admin/businesses/' + businessId + '/grant-plan', { method: 'POST', token, body }, status);
  const DAY = 86400000;

  // A fresh business so nothing from other tests is running on it.
  // Made directly: sign-up is limited to five a minute and the fixtures have used them.
  const freshUser = await prisma.user.create({ data: { email: 'grant-owner-' + suffix + '@example.com', fullName: 'Grant Owner', passwordHash: await hash(password, 4) } });
  const fresh = { accessToken: await tokenFor(freshUser.id) };
  const shop = await post('/businesses/onboarding', fresh.accessToken, { businessName: 'Grant Shop ' + suffix, branches: [{ name: 'Main' }] });

  // Finding businesses: admins only, by name or owner email, and nothing about sales or customers.
  await get('/admin/businesses', null, 401);
  await get('/admin/businesses', owner, 403);
  await get('/admin/businesses/' + shop.id, owner, 403);
  const byName = await get('/admin/businesses?search=' + encodeURIComponent('grant shop ' + suffix), support);
  assert.equal(byName.total, 1);
  assert.deepEqual([byName.businesses[0].id, byName.businesses[0].owner.email, byName.businesses[0].plan, byName.businesses[0].branches, byName.businesses[0].people],
    [shop.id, 'grant-owner-' + suffix + '@example.com', null, 1, 1]);
  assert.deepEqual(Object.keys(byName.businesses[0]).sort(), ['branches', 'createdAt', 'id', 'name', 'owner', 'people', 'plan']);
  const byEmail = await get('/admin/businesses?search=' + encodeURIComponent('GRANT-OWNER-' + suffix), support);
  assert.deepEqual(byEmail.businesses.map(item => item.id), [shop.id]);
  assert.equal((await get('/admin/businesses?search=' + encodeURIComponent('no-such-business-' + suffix), support)).total, 0);
  const firstPage = await get('/admin/businesses', support);
  assert.ok(firstPage.total >= 3 && firstPage.businesses.length <= 25 && firstPage.pageSize === 25);
  await get('/admin/businesses/' + randomUUID(), support, 404);
  await get('/admin/businesses/not-a-uuid', support, 400);
  const detail = await get('/admin/businesses/' + shop.id, support);
  assert.deepEqual([detail.entitlement.tier, detail.planName, detail.canGrant, detail.payments.length], ['free', 'Free', false, 0]);
  assert.equal((await get('/admin/businesses/' + shop.id, finance)).canGrant, true);

  // Who may grant, and what a grant needs
  await grant(support, shop.id, { tier: 'growth', days: 30, reason: 'Support cannot grant' }, 403);
  await grant(owner, shop.id, { tier: 'growth', days: 30, reason: 'Owners cannot grant' }, 403);
  await grant(fresh.accessToken, shop.id, { tier: 'growth', days: 30, reason: 'Not even to themselves' }, 403);
  await grant(finance, shop.id, { tier: 'growth', days: 30, reason: 'no' }, 400);
  await grant(finance, shop.id, { tier: 'free', days: 30, reason: 'Free is not a grant' }, 400);
  await grant(finance, shop.id, { tier: 'growth', days: 0, reason: 'Zero days' }, 400);
  await grant(finance, shop.id, { tier: 'growth', days: 367, reason: 'Too long' }, 400);
  await grant(finance, shop.id, { tier: 'growth', days: 30, reason: 'Extra field', amountKobo: 1 }, 400);
  await grant(finance, randomUUID(), { tier: 'growth', days: 30, reason: 'No such business' }, 404);
  assert.equal(await prisma.subscriptionCharge.count({ where: { businessId: shop.id } }), 0, 'refused grants leave nothing behind');

  // A grant to a business on the free plan starts now.
  const before = Date.now();
  const first = await grant(finance, shop.id, { tier: 'growth', days: 30, reason: 'Goodwill after the outage' });
  assert.equal(first.extended, false);
  assert.match(first.summary, /^Granted Growth for 30 days to Grant Shop /);
  assert.ok(Math.abs(Date.parse(first.periodStart) - before) < 60000 && Date.parse(first.periodEnd) - Date.parse(first.periodStart) === 30 * DAY);
  const growth = (await get('/admin/plans', support)).tiers.find(tier => tier.code === 'growth');
  const billing = await get('/billing/status?businessId=' + shop.id, fresh.accessToken);
  assert.deepEqual([billing.subscription.status, billing.subscription.planName, billing.entitlement.tier, billing.entitlement.maxStaff],
    ['ACTIVE', 'Growth · Granted by KASSA', 'growth', growth.maxStaff]);
  assert.equal(billing.history[0].amountKobo, 0);

  // The same plan again is added after the current period: an extension.
  const second = await grant(finance, shop.id, { tier: 'growth', days: 10, reason: 'Ten more days agreed by phone' });
  assert.equal(second.extended, true);
  assert.deepEqual([second.periodStart, Date.parse(second.periodEnd) - Date.parse(second.periodStart)], [first.periodEnd, 10 * DAY]);
  assert.match(second.summary, /^Extended Growth by 10 days to Grant Shop /);

  // A different plan is refused in plain words, and changes nothing.
  for (const tier of ['starter', 'business']) {
    const refused = await grant(finance, shop.id, { tier, days: 30, reason: 'Different plan while one is running' }, 409);
    assert.match(String(refused.message), /different plan running until \d{1,2} \w{3} \d{4}\./);
  }
  const after = await get('/admin/businesses/' + shop.id, finance);
  assert.deepEqual(after.payments.map(item => [item.grantedByAdmin, item.amountKobo, item.status, item.durationDays]), [[true, 0, 'SUCCEEDED', 10], [true, 0, 'SUCCEEDED', 30]]);
  assert.deepEqual([after.entitlement.tier, after.planName], ['growth', 'Growth']);
  assert.deepEqual([after.entitlement.expiresAt, after.coveredUntil], [first.periodEnd, second.periodEnd]);
  assert.equal((await get('/admin/businesses?search=' + encodeURIComponent('grant shop ' + suffix), support)).businesses[0].plan.planName, 'Growth · Granted by KASSA');

  // Both grants are in the admin log with who and why.
  const entries = await prisma.adminAuditLog.findMany({ where: { action: 'subscription.grant', targetId: shop.id }, orderBy: { createdAt: 'asc' } });
  assert.deepEqual(entries.map(entry => entry.reason), ['Goodwill after the outage', 'Ten more days agreed by phone']);
  assert.ok(entries.every(entry => /^grant-finance-/.test(entry.adminEmail) && entry.after.tier === 'growth'));
});

test('admin panel: only a super admin manages administrators; changes need a reason, are logged, take effect at once, and cannot lock the panel', async () => {
  const { hash } = require('bcryptjs');
  const make = async (name, data = {}) => {
    const user = await prisma.user.create({ data: { email: name + '-' + suffix + '@example.com', fullName: name, passwordHash: await hash(password, 4), ...data } });
    return { id: user.id, email: user.email, token: await tokenFor(user.id) };
  };
  const admin = async (name, role) => { const made = await make(name, { adminRole: role, isPlatformAdmin: true }); await passTwoStep(made.id, made.token); return made; };
  const superA = await admin('team-super-a', 'SUPER'), finance = await admin('team-finance', 'FINANCE'), support = await admin('team-support', 'SUPPORT');
  const newcomer = await make('team-newcomer', { emailVerificationRequired: true, emailVerifiedAt: new Date() });
  const unverified = await make('team-unverified', { emailVerificationRequired: true });
  const call = (method, path, token, body, status = 200) => expectStatus('/admin/admins' + path, { method, token, body }, status);
  const others = await prisma.user.findMany({ where: { adminRole: 'SUPER', id: { not: superA.id } }, select: { id: true } });
  try {
    // Leave superA as the only super admin for the "last one" checks.
    await prisma.user.updateMany({ where: { id: { in: others.map(user => user.id) } }, data: { adminRole: 'FINANCE' } });

    // Only a super admin sees or changes the team.
    await get('/admin/admins', null, 401);
    for (const token of [finance.token, support.token, newcomer.token]) {
      await get('/admin/admins', token, 403);
      await call('POST', '', token, { email: newcomer.email, role: 'SUPER', reason: 'Trying to add' }, 403);
      await call('PATCH', '/' + support.id, token, { role: 'SUPER', reason: 'Trying to raise' }, 403);
      await call('POST', '/' + superA.id + '/remove', token, { reason: 'Trying to remove' }, 403);
    }
    await call('POST', '', newcomer.token, { email: newcomer.email, role: 'SUPER', reason: 'Adding myself' }, 403);
    assert.deepEqual([(await get('/admin/me', superA.token)).canManageAdmins, (await get('/admin/me', finance.token)).canManageAdmins], [true, false]);
    const team = await get('/admin/admins', superA.token);
    assert.deepEqual(team.filter(row => [superA.id, finance.id, support.id].includes(row.id)).map(row => [row.role, row.isYou]), [['SUPER', true], ['FINANCE', false], ['SUPPORT', false]]);
    assert.deepEqual(Object.keys(team[0]).sort(), ['email', 'fullName', 'id', 'isYou', 'role', 'twoStep']);

    // Adding: an existing, verified account, with a reason.
    await call('POST', '', superA.token, { email: newcomer.email, role: 'SUPPORT', reason: 'no' }, 400);
    await call('POST', '', superA.token, { email: newcomer.email, role: 'OWNER', reason: 'Unknown role' }, 400);
    await call('POST', '', superA.token, { email: newcomer.email, role: 'SUPPORT', reason: 'Extra field', isPlatformAdmin: true }, 400);
    assert.match(String((await call('POST', '', superA.token, { email: 'nobody-' + suffix + '@example.com', role: 'SUPPORT', reason: 'No such account' }, 404)).message), /must create an account first/);
    assert.equal(await prisma.user.count({ where: { email: 'nobody-' + suffix + '@example.com' } }), 0, 'adding never creates an account');
    assert.match(String((await call('POST', '', superA.token, { email: unverified.email, role: 'SUPPORT', reason: 'Unverified address' }, 409)).message), /has not verified its email/);
    await get('/admin/me', newcomer.token, 403);
    const added = await call('POST', '', superA.token, { email: newcomer.email.toUpperCase(), role: 'SUPPORT', reason: 'New support hire' });
    assert.deepEqual([added.summary, added.role], ['Added ' + newcomer.email + ' as Support', 'SUPPORT']);
    assert.equal((await get('/admin/me', newcomer.token)).role, 'SUPPORT', 'access starts at once, on the same session');
    assert.equal((await get('/support/inbox', newcomer.token, 403)).code, 'ADMIN_TWO_STEP_SETUP', 'a new admin must set up two-step sign-in first');
    await passTwoStep(newcomer.id, newcomer.token);
    await get('/support/inbox', newcomer.token);
    assert.match(String((await call('POST', '', superA.token, { email: newcomer.email, role: 'SUPPORT', reason: 'Same again' }, 409)).message), /already has the Support role/);

    // Changing a role
    const raised = await call('PATCH', '/' + newcomer.id, superA.token, { role: 'FINANCE', reason: 'Now handles billing' });
    assert.equal(raised.summary, 'Changed ' + newcomer.email + ' from Support to Finance');
    assert.equal((await get('/admin/me', newcomer.token)).canChangePlans, true);
    await call('PATCH', '/' + unverified.id, superA.token, { role: 'FINANCE', reason: 'Not an admin' }, 404);
    await call('PATCH', '/' + randomUUID(), superA.token, { role: 'FINANCE', reason: 'No such person' }, 404);

    // Nobody edits their own access, and the last super admin stays.
    for (const [method, path, body] of [['PATCH', '/' + superA.id, { role: 'SUPPORT', reason: 'Stepping down' }], ['POST', '/' + superA.id + '/remove', { reason: 'Leaving' }]]) {
      assert.match(String((await call(method, path, superA.token, body, 409)).message), /your own admin access/);
    }
    const second = await call('PATCH', '/' + newcomer.id, superA.token, { role: 'SUPER', reason: 'Second super admin' });
    assert.equal(second.role, 'SUPER');
    await call('PATCH', '/' + superA.id, newcomer.token, { role: 'FINANCE', reason: 'Handing over' });
    assert.match(String((await call('POST', '/' + newcomer.id + '/remove', superA.token, { reason: 'No longer super' }, 403)).message), /do not have access/);
    assert.match(String((await call('PATCH', '/' + newcomer.id, newcomer.token, { role: 'FINANCE', reason: 'Last one stepping down' }, 409)).message), /your own admin access/);
    assert.equal(await prisma.user.count({ where: { adminRole: 'SUPER' } }), 1, 'exactly one super admin remains');
    await prisma.user.update({ where: { id: superA.id }, data: { adminRole: 'SUPER' } });

    // Removing: access ends on the very next request, support inbox included.
    await call('POST', '/' + newcomer.id + '/remove', superA.token, { reason: 'x' }, 400);
    const removed = await call('POST', '/' + newcomer.id + '/remove', superA.token, { reason: 'Left the company' });
    assert.equal(removed.summary, 'Removed admin access from ' + newcomer.email + ' (was Super admin)');
    await get('/admin/me', newcomer.token, 403);
    await get('/admin/plans', newcomer.token, 403);
    await get('/support/inbox', newcomer.token, 403);
    const after = await prisma.user.findUnique({ where: { id: newcomer.id }, select: { adminRole: true, isPlatformAdmin: true } });
    assert.deepEqual(after, { adminRole: null, isPlatformAdmin: false });
    const left = await prisma.user.findUnique({ where: { id: newcomer.id }, select: { adminTotpEnrolledAt: true, _count: { select: { adminSessions: true, adminRecoveryCodes: true } } } });
    assert.deepEqual(left, { adminTotpEnrolledAt: null, _count: { adminSessions: 0, adminRecoveryCodes: 0 } }, 'removal clears two-step sign-in and open panel sessions');
    await call('POST', '/' + newcomer.id + '/remove', superA.token, { reason: 'Already removed' }, 404);

    // Everything is in the admin log with who and why.
    const log = await prisma.adminAuditLog.findMany({ where: { targetId: newcomer.id, action: { startsWith: 'admins.' } }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(log.map(entry => [entry.action, entry.before.role, entry.after.role, entry.reason]), [
      ['admins.add', null, 'SUPPORT', 'New support hire'], ['admins.role', 'SUPPORT', 'FINANCE', 'Now handles billing'],
      ['admins.role', 'FINANCE', 'SUPER', 'Second super admin'], ['admins.remove', 'SUPER', null, 'Left the company'],
    ]);
    assert.ok(log.every(entry => entry.adminEmail === superA.email));
  } finally {
    await prisma.user.updateMany({ where: { id: { in: [superA.id, finance.id, support.id, newcomer.id] } }, data: { adminRole: null, isPlatformAdmin: false } });
    await prisma.user.updateMany({ where: { id: { in: others.map(user => user.id) } }, data: { adminRole: 'SUPER' } });
  }
});

test('admin two-step sign-in: the panel and the support inbox stay shut until a code is set up and entered in this browser', async () => {
  const { hash } = require('bcryptjs');
  const totp = require('../src/admin/totp');
  const { TwoStepService } = require('../src/admin/two-step.service');
  const make = async (name, role) => {
    const user = await prisma.user.create({ data: { email: name + '-' + suffix + '@example.com', fullName: name, passwordHash: await hash(password, 4), ...(role ? { adminRole: role, isPlatformAdmin: true } : {}) } });
    return { id: user.id, email: user.email, token: tokenFor(user.id) };
  };
  // Requests with an explicit two-step session (or none), independent of the helper used by the other tests.
  const call = async (path, person, { session, body, method } = {}) => {
    const res = await fetch(origin + '/api/v1' + path, { method: method ?? (body ? 'POST' : 'GET'),
      headers: { Authorization: 'Bearer ' + person.token, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(session ? { 'x-kassa-admin-session': session } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const row = id => prisma.user.findUnique({ where: { id }, select: { adminTotpSecret: true, adminTotpPendingSecret: true, adminTotpEnrolledAt: true, adminTotpLastStep: true, adminTotpFailedCount: true, adminTotpLockedUntil: true } });
  const ada = await make('twostep-ada', 'FINANCE'), outsider = await make('twostep-outsider', null);

  // Before setup: the role alone opens nothing.
  assert.deepEqual((await call('/admin/me', ada)).data.twoStep, { enrolled: false, verified: false });
  for (const path of ['/admin/plans', '/admin/businesses', '/admin/audit-log', '/support/inbox']) {
    const shut = await call(path, ada);
    assert.deepEqual([shut.status, shut.data.code], [403, 'ADMIN_TWO_STEP_SETUP'], path);
  }
  assert.equal((await call('/admin/two-step/verify', ada, { body: { code: '123456' } })).data.code, 'ADMIN_TWO_STEP_SETUP');
  for (const path of ['/admin/two-step/setup', '/admin/two-step/confirm', '/admin/two-step/verify']) {
    assert.equal((await call(path, outsider, { body: { code: '123456' } })).status, 403, 'not for non-admins: ' + path);
  }

  // Setup: nothing is switched on until a code proves the app has the secret.
  const begun = (await call('/admin/two-step/setup', ada, { body: {} })).data;
  assert.match(begun.secret, /^[A-Z2-7]{32}$/);
  assert.ok(begun.otpauthUrl.includes('secret=' + begun.secret) && begun.otpauthUrl.includes(encodeURIComponent(ada.email)));
  const stored = await row(ada.id);
  assert.ok(stored.adminTotpPendingSecret.startsWith('v1.') && !stored.adminTotpPendingSecret.includes(begun.secret), 'the secret is stored encrypted');
  assert.deepEqual([stored.adminTotpSecret, stored.adminTotpEnrolledAt], [null, null]);
  assert.equal((await call('/admin/two-step/confirm', ada, { body: { code: '000000' } })).status, 400);
  assert.equal((await call('/admin/plans', ada)).data.code, 'ADMIN_TWO_STEP_SETUP');
  const step = totp.stepAt(Date.now());
  const confirmed = await call('/admin/two-step/confirm', ada, { body: { code: totp.totpCode(begun.secret, step) } });
  assert.equal(confirmed.status, 200);
  const { sessionToken, recoveryCodes } = confirmed.data;
  assert.equal(recoveryCodes.length, 10);
  assert.ok(recoveryCodes.every(code => /^[A-Z2-9]{5}-[A-Z2-9]{5}$/.test(code)) && new Set(recoveryCodes).size === 10);
  const hashes = await prisma.adminRecoveryCode.findMany({ where: { userId: ada.id } });
  assert.ok(hashes.length === 10 && hashes.every(item => /^[0-9a-f]{64}$/.test(item.codeHash) && !recoveryCodes.includes(item.codeHash)), 'only hashes of recovery codes are kept');
  assert.equal(await prisma.adminAuditLog.count({ where: { action: 'two-step.setup', targetId: ada.id } }), 1);

  // The session from the code opens the panel; without it, or with someone else's, it stays shut.
  assert.deepEqual((await call('/admin/me', ada, { session: sessionToken })).data.twoStep, { enrolled: true, verified: true });
  assert.equal((await call('/admin/plans', ada, { session: sessionToken })).status, 200);
  assert.equal((await call('/support/inbox', ada, { session: sessionToken })).status, 200);
  assert.deepEqual((await call('/admin/me', ada)).data.twoStep, { enrolled: true, verified: false });
  for (const session of [undefined, 'x'.repeat(43), sessionToken.slice(0, -1) + (sessionToken.endsWith('A') ? 'B' : 'A')]) {
    const shut = await call('/admin/plans', ada, { session });
    assert.deepEqual([shut.status, shut.data.code], [403, 'ADMIN_TWO_STEP_REQUIRED']);
  }
  const bo = await make('twostep-bo', 'SUPER');
  await passTwoStep(bo.id, bo.token);
  assert.equal((await call('/admin/plans', bo, { session: sessionToken })).data.code, 'ADMIN_TWO_STEP_REQUIRED', 'a session only works for the admin it was given to');
  assert.equal((await call('/admin/plans', outsider, { session: sessionToken })).status, 403);
  assert.equal((await call('/admin/two-step/setup', ada, { body: {} })).status, 409, 'setup cannot be run again over a working one');

  // Entering a code later: the used code is refused, the next one works, a recovery code works once.
  const replay = await call('/admin/two-step/verify', ada, { body: { code: totp.totpCode(begun.secret, step) } });
  assert.equal(replay.status, 400, 'a code that was already used is refused');
  const next = await call('/admin/two-step/verify', ada, { body: { code: totp.totpCode(begun.secret, step + 1) } });
  assert.deepEqual([next.status, next.data.recoveryCodesLeft], [200, null]);
  assert.equal((await call('/admin/plans', ada, { session: next.data.sessionToken })).status, 200);
  const byRecovery = await call('/admin/two-step/verify', ada, { body: { code: recoveryCodes[0].toLowerCase().replace('-', ' ') } });
  assert.deepEqual([byRecovery.status, byRecovery.data.recoveryCodesLeft], [200, 9]);
  assert.equal((await call('/admin/two-step/verify', ada, { body: { code: recoveryCodes[0] } })).status, 400, 'a recovery code works once');
  assert.equal(await prisma.adminAuditLog.count({ where: { action: 'two-step.recovery-code', targetId: ada.id } }), 1);

  // A session ends when it expires or when the admin locks the panel.
  const { createHash } = require('node:crypto');
  await prisma.adminSession.updateMany({ where: { tokenHash: createHash('sha256').update(sessionToken).digest('hex') }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await call('/admin/plans', ada, { session: sessionToken })).data.code, 'ADMIN_TWO_STEP_REQUIRED');
  assert.equal((await call('/admin/two-step/lock', ada, { session: next.data.sessionToken, body: {} })).status, 200);
  assert.equal((await call('/admin/plans', ada, { session: next.data.sessionToken })).data.code, 'ADMIN_TWO_STEP_REQUIRED');

  // Guessing: five wrong codes lock it for fifteen minutes, even for the right code.
  const cy = await make('twostep-cy', 'SUPPORT');
  const cySecret = totp.newTotpSecret();
  await prisma.user.update({ where: { id: cy.id }, data: { adminTotpSecret: totp.sealSecret(cySecret), adminTotpEnrolledAt: new Date() } });
  for (let i = 1; i <= 4; i++) assert.equal((await call('/admin/two-step/verify', cy, { body: { code: i % 2 ? '000000' : 'AAAAA-BBBBB' } })).status, 400);
  assert.equal((await row(cy.id)).adminTotpFailedCount, 4);
  const fifth = await call('/admin/two-step/verify', cy, { body: { code: '111111' } });
  assert.deepEqual([fifth.status, /15 minutes/.test(fifth.data.message)], [429, true]);
  const right = await call('/admin/two-step/verify', cy, { body: { code: totp.totpCode(cySecret, totp.stepAt(Date.now())) } });
  assert.equal(right.status, 429, 'locked: the right code is refused too');
  assert.ok((await row(cy.id)).adminTotpLockedUntil > new Date(Date.now() + 14 * 60000));
  assert.equal(await prisma.adminAuditLog.count({ where: { action: 'two-step.locked', targetId: cy.id } }), 1);
  await prisma.user.update({ where: { id: cy.id }, data: { adminTotpLockedUntil: new Date(Date.now() - 1000) } });
  assert.equal((await call('/admin/two-step/verify', cy, { body: { code: totp.totpCode(cySecret, totp.stepAt(Date.now())) } })).status, 200, 'after the lock the right code works');

  // A super admin can reset someone else's; never their own; other roles cannot.
  const reset = (person, targetId, reason) => call('/admin/admins/' + targetId + '/reset-two-step', person, { session: adminSessions.get(person.token), body: { reason } });
  assert.equal((await reset({ ...ada, token: await passTwoStep(ada.id, ada.token) }, cy.id, 'Finance trying')).status, 403);
  assert.equal((await reset(bo, bo.id, 'Resetting my own')).status, 409);
  assert.equal((await reset(bo, cy.id, 'no')).status, 400);
  assert.equal((await reset(bo, outsider.id, 'Not an admin')).status, 404);
  const done = await reset(bo, cy.id, 'Lost phone, identity confirmed on a call');
  assert.deepEqual([done.status, done.data.summary], [200, 'Reset two-step sign-in for ' + cy.email]);
  assert.deepEqual(await row(cy.id), { adminTotpSecret: null, adminTotpPendingSecret: null, adminTotpEnrolledAt: null, adminTotpLastStep: null, adminTotpFailedCount: 0, adminTotpLockedUntil: null });
  assert.equal(await prisma.adminSession.count({ where: { userId: cy.id } }), 0);
  assert.deepEqual((await call('/admin/me', cy)).data.twoStep, { enrolled: false, verified: false });
  assert.equal((await reset(bo, cy.id, 'Nothing to reset now')).status, 409);

  // Emergency reset from the environment: once for each distinct value.
  const service = app.get(TwoStepService);
  const kept = process.env.KASSA_RESET_ADMIN_TWO_STEP;
  try {
    process.env.KASSA_RESET_ADMIN_TWO_STEP = outsider.email;
    await service.onModuleInit();
    process.env.KASSA_RESET_ADMIN_TWO_STEP = ada.email.toUpperCase() + '#1';
    await service.onModuleInit();
    assert.equal((await row(ada.id)).adminTotpEnrolledAt, null);
    assert.equal(await prisma.adminSession.count({ where: { userId: ada.id } }) + await prisma.adminRecoveryCode.count({ where: { userId: ada.id } }), 0);
    await prisma.user.update({ where: { id: ada.id }, data: { adminTotpEnrolledAt: new Date() } });
    await service.onModuleInit();
    assert.notEqual((await row(ada.id)).adminTotpEnrolledAt, null, 'the same value does not reset a fresh setup');
    process.env.KASSA_RESET_ADMIN_TWO_STEP = ada.email + '#2';
    await service.onModuleInit();
    assert.equal((await row(ada.id)).adminTotpEnrolledAt, null);
    assert.equal(await prisma.adminAuditLog.count({ where: { action: 'two-step.env-reset', targetId: ada.id } }), 2);
    assert.equal(await prisma.adminAuditLog.count({ where: { action: 'two-step.env-reset', targetId: outsider.id } }), 0);
  } finally {
    if (kept === undefined) delete process.env.KASSA_RESET_ADMIN_TWO_STEP; else process.env.KASSA_RESET_ADMIN_TWO_STEP = kept;
    await prisma.user.updateMany({ where: { id: { in: [ada.id, bo.id, cy.id] } }, data: { adminRole: null, isPlatformAdmin: false } });
  }
});

test('admin panel: payments list and re-check, accounts list and suspension, and dashboard figures that hold no business sales', async () => {
  const { hash } = require('bcryptjs');
  const make = async (name, data = {}) => {
    const user = await prisma.user.create({ data: { email: name + '-' + suffix + '@example.com', fullName: name, passwordHash: await hash(password, 4), ...data } });
    return { id: user.id, email: user.email, token: tokenFor(user.id) };
  };
  const admin = async (name, role) => { const made = await make(name, { adminRole: role, isPlatformAdmin: true }); await passTwoStep(made.id, made.token); return made; };
  const boss = await admin('ops-super', 'SUPER'), finance = await admin('ops-finance', 'FINANCE'), support = await admin('ops-support', 'SUPPORT');
  const owner = await make('ops-owner');
  const shop = await post('/businesses/onboarding', owner.token, { businessName: 'Ops Shop ' + suffix, branches: [{ name: 'Main' }] });
  const charge = (data) => prisma.subscriptionCharge.create({ data: { businessId: shop.id, planCode: 'starter_monthly', planName: 'Starter · Monthly', durationDays: 30, amountKobo: 200000,
    reference: 'KSB-' + randomUUID(), status: 'PENDING', gatewayDomain: 'test', gatewayProvider: 'MONNIFY', entitlement: { maxBranches: 1, maxStaff: 3, ownerIncluded: false, features: { customers: true, reports: true, grossProfit: true, dataExport: true } }, ...data } });
  // A business has one invoice awaiting payment at a time; earlier ones are marked replaced but can still have been paid.
  const waiting = await charge({}), unpaid = await charge({ status: 'SUPERSEDED' }), expired = await charge({ status: 'SUPERSEDED' });
  const paid = await charge({ status: 'SUCCEEDED', confirmedAt: new Date(Date.now() - 86400000), periodStart: new Date(Date.now() - 86400000), periodEnd: new Date(Date.now() - 3600000) });

  // ---- Payments
  await get('/admin/payments', null, 401);
  await get('/admin/payments', owner.token, 403);
  const mine = await get('/admin/payments?search=' + encodeURIComponent('ops shop ' + suffix), support.token);
  assert.deepEqual([mine.total, mine.canRecheck, mine.payments.length], [4, false, 4]);
  assert.deepEqual(Object.keys(mine.payments[0]).sort(), ['amountKobo', 'business', 'confirmedAt', 'createdAt', 'grantedByAdmin', 'id', 'periodEnd', 'planName', 'recheckable', 'reference', 'status']);
  const pending = await get('/admin/payments?status=PENDING&search=' + encodeURIComponent('OPS SHOP ' + suffix), finance.token);
  assert.deepEqual([pending.total, pending.canRecheck, pending.payments.every(item => item.status === 'PENDING' && item.recheckable)], [1, true, true]);
  const replaced = await get('/admin/payments?status=SUPERSEDED&search=' + encodeURIComponent('ops shop ' + suffix), finance.token);
  assert.deepEqual([replaced.total, replaced.payments.every(item => item.recheckable)], [2, true]);
  assert.equal((await get('/admin/payments?search=' + waiting.reference.toLowerCase(), support.token)).payments[0].id, waiting.id);
  assert.equal((await get('/admin/payments?status=SUCCEEDED&search=' + encodeURIComponent('ops shop ' + suffix), support.token)).payments[0].recheckable, false);

  const recheck = (person, id, status = 200) => expectStatus('/admin/payments/' + id + '/recheck', { method: 'POST', token: person.token, body: {} }, status);
  await recheck(support, waiting.id, 403);
  await recheck(owner, waiting.id, 403);
  await recheck(finance, randomUUID(), 404);
  assert.match(String((await recheck(finance, paid.id, 409)).message), /already settled/);

  // Monnify is faked for the re-check; every other request goes out as normal.
  const realFetch = global.fetch;
  const monnifyVars = ['MONNIFY_ENVIRONMENT', 'MONNIFY_API_KEY', 'MONNIFY_SECRET_KEY', 'MONNIFY_CONTRACT_CODE'];
  const keptEnv = Object.fromEntries(monnifyVars.map(key => [key, process.env[key]]));
  Object.assign(process.env, { MONNIFY_ENVIRONMENT: 'sandbox', MONNIFY_API_KEY: 'MK_TEST_fixture', MONNIFY_SECRET_KEY: 'fixture-secret', MONNIFY_CONTRACT_CODE: 'fixture-contract' });
  const run = Date.now();   // keeps Monnify's transaction references unique between runs
  let monnify = () => { throw new Error('unexpected Monnify call'); };
  global.fetch = async (url, options) => {
    if (!String(url).startsWith('https://sandbox.monnify.com')) return realFetch(url, options);
    const body = String(url).endsWith('/auth/login') ? { accessToken: 'token' } : monnify(decodeURIComponent(String(url).split('paymentReference=')[1] ?? ''));
    return body ? { ok: true, json: async () => ({ requestSuccessful: true, responseBody: body }) } : { ok: false, status: 503, json: async () => ({ requestSuccessful: false }) };
  };
  try {
    // Monnify says not paid yet: nothing changes and nothing is logged.
    monnify = reference => ({ paymentReference: reference, transactionReference: 'MNFY|' + run + '|22', currencyCode: 'NGN', paymentStatus: 'PENDING', amountPaid: 0 });
    const still = await recheck(finance, unpaid.id);
    assert.deepEqual([still.status, still.changed, /has not received this payment/.test(still.message)], ['SUPERSEDED', false, true]);
    assert.equal(await prisma.adminAuditLog.count({ where: { action: 'payments.recheck', targetId: unpaid.id } }), 0);
    assert.equal((await prisma.subscriptionCharge.findUnique({ where: { id: unpaid.id } })).status, 'SUPERSEDED', 'the invoice itself is unchanged');

    // Monnify says a different amount was paid: refused, nothing changes.
    monnify = reference => ({ paymentReference: reference, transactionReference: 'MNFY|' + run + '|23', currencyCode: 'NGN', paymentStatus: 'PAID', amountPaid: 1500 });
    assert.match(String((await recheck(finance, unpaid.id, 409)).message), /amount does not match/);
    assert.equal((await prisma.subscriptionCharge.findUnique({ where: { id: unpaid.id } })).status, 'SUPERSEDED');

    // Monnify unreachable: said plainly, nothing changes.
    monnify = () => null;
    assert.equal((await recheck(finance, unpaid.id, 502)).message.includes('Monnify'), true);

    // Monnify says it expired with nothing paid: marked failed and logged.
    monnify = reference => ({ paymentReference: reference, transactionReference: 'MNFY|' + run + '|24', currencyCode: 'NGN', paymentStatus: 'EXPIRED', amountPaid: 0 });
    const dead = await recheck(finance, expired.id);
    assert.deepEqual([dead.status, dead.changed], ['FAILED', true]);

    // Monnify says paid in full: the plan starts for the business, once.
    monnify = reference => ({ paymentReference: reference, transactionReference: 'MNFY|' + run + '|25', currencyCode: 'NGN', paymentStatus: 'PAID', amountPaid: 2000 });
    assert.equal((await get('/billing/status?businessId=' + shop.id, owner.token)).entitlement.tier, 'free');
    const fixed = await recheck(finance, waiting.id);
    assert.deepEqual([fixed.status, fixed.changed], ['SUCCEEDED', true]);
    assert.match(fixed.message, /^Monnify confirms this payment\. Starter · Monthly is active for Ops Shop .* until \d{1,2} \w{3} \d{4}\.$/);
    const billing = await get('/billing/status?businessId=' + shop.id, owner.token);
    assert.deepEqual([billing.entitlement.tier, billing.subscription.status], ['starter', 'ACTIVE']);
    assert.match(String((await recheck(finance, waiting.id, 409)).message), /already settled/);
    // The same Monnify transaction offered for another invoice is refused, not applied twice.
    assert.match(String((await recheck(finance, unpaid.id, 409)).message), /already recorded against another invoice/);
    assert.equal((await prisma.subscriptionCharge.findUnique({ where: { id: unpaid.id } })).status, 'SUPERSEDED');
    const entries = await prisma.adminAuditLog.findMany({ where: { action: 'payments.recheck', targetId: { in: [waiting.id, expired.id] } } });
    assert.deepEqual(entries.map(entry => entry.after.status).sort(), ['FAILED', 'SUCCEEDED']);
    assert.ok(entries.every(entry => entry.adminEmail === finance.email));
  } finally {
    global.fetch = realFetch;
    for (const key of monnifyVars) { if (keptEnv[key] === undefined) delete process.env[key]; else process.env[key] = keptEnv[key]; }
  }

  // ---- Accounts and suspension
  const target = await make('ops-target', { emailVerificationRequired: true, emailVerifiedAt: new Date() });
  // Sign-in is called on the service itself: over HTTP it is limited per address and earlier tests have used the allowance.
  const { AuthService } = require('../src/auth/auth.service');
  const auth = app.get(AuthService);
  const login = (pass = password) => auth.login({ email: target.email, password: pass }).then(value => ({ ok: true, value }), error => ({ ok: false, status: error.getStatus(), body: error.getResponse() }));
  const session = (await login()).value;
  await post('/businesses/onboarding', session.accessToken, { businessName: 'Target Shop ' + suffix, branches: [{ name: 'Main' }] });
  await get('/admin/users', owner.token, 403);
  const found = await get('/admin/users?search=' + encodeURIComponent('OPS-TARGET-' + suffix), support.token);
  assert.deepEqual([found.total, found.canSuspend, found.users[0].id, found.users[0].suspendedAt, found.users[0].emailVerified, found.users[0].businesses.map(item => item.role)],
    [1, false, target.id, null, true, ['Owner']]);
  assert.deepEqual(Object.keys(found.users[0]).sort(), ['businesses', 'createdAt', 'email', 'emailVerified', 'fullName', 'id', 'isAdmin', 'isYou', 'suspendedAt', 'suspendedReason']);
  assert.equal((await get('/admin/users?search=' + encodeURIComponent('ops-target-' + suffix), boss.token)).canSuspend, true);
  const act = (person, id, what, reason, status = 200) => expectStatus('/admin/users/' + id + '/' + what, { method: 'POST', token: person.token, body: { reason } }, status);
  await act(finance, target.id, 'suspend', 'Finance cannot suspend', 403);
  await act(support, target.id, 'suspend', 'Support cannot suspend', 403);
  await act(boss, target.id, 'suspend', 'no', 400);
  await act(boss, boss.id, 'suspend', 'Suspending myself', 409);
  assert.match(String((await act(boss, finance.id, 'suspend', 'Suspending an admin', 409)).message), /Remove their admin access first/);
  await act(boss, randomUUID(), 'suspend', 'No such account', 404);
  await act(boss, target.id, 'unsuspend', 'Not suspended', 409);
  await get('/auth/me', session.accessToken);

  const done = await act(boss, target.id, 'suspend', 'Chargeback fraud reported');
  assert.equal(done.summary, 'Suspended ' + target.email);
  // Signed out everywhere at once: the access token, the refresh token and a fresh sign-in all fail.
  await get('/auth/me', session.accessToken, 401);
  await get('/auth/me', target.token, 401);
  assert.equal(await auth.refresh({ refreshToken: session.refreshToken }).then(() => 'refreshed', error => error.getStatus()), 401);
  const refused = await login();
  assert.deepEqual([refused.ok, refused.status, refused.body.code, refused.body.message], [false, 403, 'ACCOUNT_SUSPENDED', 'This account has been suspended. Contact KASSA support: chat@kassa.com.ng or +234 906 021 1353.']);
  // A wrong password still gets the ordinary answer, so a stranger learns nothing.
  const wrong = await login('Wrong-password-123!');
  assert.deepEqual([wrong.status, wrong.body.message], [401, 'Invalid email or password']);
  await act(boss, target.id, 'suspend', 'Twice', 409);
  const listed = await get('/admin/users?suspended=1&search=' + encodeURIComponent('ops-target-' + suffix), support.token);
  assert.deepEqual([listed.total, listed.users[0].suspendedReason, !!listed.users[0].suspendedAt], [1, 'Chargeback fraud reported', true]);
  // Their business is untouched.
  assert.equal(await prisma.business.count({ where: { name: 'Target Shop ' + suffix } }), 1);

  await act(boss, target.id, 'unsuspend', 'Cleared after review');
  const back = (await login()).value;
  await get('/auth/me', back.accessToken);
  await get('/auth/me', session.accessToken, 401);   // the old session stays dead
  const log = await prisma.adminAuditLog.findMany({ where: { targetId: target.id, action: { startsWith: 'users.' } }, orderBy: { createdAt: 'asc' } });
  assert.deepEqual(log.map(entry => [entry.action, entry.reason, entry.adminEmail]), [['users.suspend', 'Chargeback fraud reported', boss.email], ['users.unsuspend', 'Cleared after review', boss.email]]);

  // ---- Dashboard figures
  await get('/admin/stats', owner.token, 403);
  const forSupport = await get('/admin/stats', support.token), forFinance = await get('/admin/stats', finance.token);
  assert.equal(forSupport.income, null, 'income is for Finance and Super admin only');
  assert.equal(forFinance.income.length, 6);
  assert.ok(forFinance.income.every(item => /^\d{4}-\d{2}$/.test(item.month) && Number.isInteger(item.kobo)) && forFinance.income.at(-1).kobo >= 200000);
  assert.deepEqual(Object.keys(forSupport).sort(), ['days', 'income', 'payments', 'plans', 'signups', 'totals']);
  assert.deepEqual(Object.keys(forSupport.totals).sort(), ['accounts', 'businesses', 'payingBusinesses', 'paymentsAwaiting', 'suspendedAccounts']);
  assert.equal(forSupport.days.length, 30);
  for (const series of [forSupport.signups.accounts, forSupport.signups.businesses, forSupport.payments.paid, forSupport.payments.awaiting, forSupport.payments.notCompleted]) assert.equal(series.length, 30);
  assert.ok(forSupport.signups.accounts.at(-1) >= 5 && forSupport.signups.businesses.at(-1) >= 2 && forSupport.payments.paid.at(-1) >= 1 && forSupport.payments.notCompleted.at(-1) >= 1);
  assert.deepEqual(forSupport.plans.slice(0, 5).map(plan => plan.code), ['free', 'starter', 'growth', 'business', 'enterprise']);
  assert.equal(forSupport.plans.reduce((sum, plan) => sum + plan.businesses, 0), forSupport.totals.businesses, 'every business is counted on exactly one plan');
  assert.ok(forSupport.plans.find(plan => plan.code === 'starter').businesses >= 1);
  assert.ok(!/sale|revenue|customer|product|stock/i.test(JSON.stringify(forFinance).replace(/notCompleted|paymentsAwaiting/g, '')), 'no business sales, stock or customers in the figures');

  await prisma.user.updateMany({ where: { id: { in: [boss.id, finance.id, support.id] } }, data: { adminRole: null, isPlatformAdmin: false } });
});
