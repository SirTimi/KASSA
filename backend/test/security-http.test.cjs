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
async function request(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(origin + '/api/v1' + path, {
    method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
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
  app = await NestFactory.create(AppModule, { rawBody: true, logger: false, abortOnError: false });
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
