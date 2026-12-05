const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { compare } = require('bcryptjs');
const { AuthService } = require('../src/auth/auth.service');
const { AccessTokenGuard } = require('../src/auth/access-token.guard');
const { recoveryConfig } = require('../src/auth/recovery-email');

const token = 'a'.repeat(43);
const digest = value => createHash('sha256').update(value).digest('hex');
const password = 'Secure-new-password-123';

function fixture(options = {}) {
  const user = { id: 'user-1', email: 'owner@example.com', authVersion: 0, resetExpiresAt: new Date(Date.now() + 60000), ...options.user };
  const calls = { updates: [], revoked: [] };
  const prisma = {
    user: {
      findUnique: async ({ where }) => options.missing ? null : where.resetTokenHash && where.resetTokenHash !== digest(token) ? null : user,
      updateMany: async args => { calls.updates.push(args); return { count: options.claim === false ? 0 : 1 }; },
    },
    authSession: { deleteMany: async args => { calls.revoked.push(args); } },
  };
  prisma.$transaction = async fn => fn(prisma);
  return { service: new AuthService(prisma, {}), prisma, calls };
}

test('recovery uses a trusted origin and fails closed when configuration is absent', () => {
  const old = { ...process.env };
  try {
    delete process.env.RESEND_API_KEY;
    assert.throws(() => recoveryConfig(), { status: 503 });
    process.env.RESEND_API_KEY = 'mock-key';
    process.env.PASSWORD_RESET_FROM = 'KASSA <no-reply@example.com>';
    process.env.PASSWORD_RESET_ORIGIN = 'https://example.com';
    assert.equal(recoveryConfig().origin, 'https://example.com');
    process.env.PASSWORD_RESET_ORIGIN = 'https://example.com/evil';
    assert.throws(() => recoveryConfig(), { status: 503 });
  } finally {
    for (const key of ['RESEND_API_KEY', 'PASSWORD_RESET_FROM', 'PASSWORD_RESET_ORIGIN']) {
      if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key];
    }
  }
});

test('reset request stores only a token hash and does not disclose account existence', async () => {
  const oldFetch = global.fetch;
  const old = { ...process.env };
  try {
    process.env.RESEND_API_KEY = 'mock-key';
    process.env.PASSWORD_RESET_FROM = 'KASSA <no-reply@example.com>';
    process.env.PASSWORD_RESET_ORIGIN = 'https://example.com';
    let sent;
    global.fetch = async (url, options) => { assert.equal(url, 'https://api.resend.com/emails'); sent = JSON.parse(options.body); return { ok: true }; };
    const f = fixture();
    const result = await f.service.forgotPassword({ email: 'OWNER@example.com' });
    const secret = sent.text.match(/#token=([A-Za-z0-9_-]{43})/)[1];
    assert.equal(f.calls.updates[0].data.resetTokenHash, digest(secret));
    assert.ok(f.calls.updates[0].data.resetExpiresAt > new Date());
    assert.equal(JSON.stringify(result).includes(secret), false);
    const unknown = await fixture({ missing: true }).service.forgotPassword({ email: 'unknown@example.com' });
    assert.deepEqual(result, unknown);
  } finally {
    global.fetch = oldFetch;
    for (const key of ['RESEND_API_KEY', 'PASSWORD_RESET_FROM', 'PASSWORD_RESET_ORIGIN']) {
      if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key];
    }
  }
});

test('valid reset hashes password, consumes token and revokes sessions', async () => {
  const { service, calls } = fixture();
  await service.resetPassword({ token, newPassword: password });
  const update = calls.updates[0];
  assert.equal(update.where.resetTokenHash, digest(token));
  assert.equal(update.data.resetTokenHash, null);
  assert.equal(update.data.resetExpiresAt, null);
  assert.deepEqual(update.data.authVersion, { increment: 1 });
  assert.equal(await compare(password, update.data.passwordHash), true);
  assert.deepEqual(calls.revoked, [{ where: { userId: 'user-1' } }]);
});

test('expired, unknown and concurrently consumed reset tokens fail', async () => {
  for (const options of [{ user: { resetExpiresAt: new Date(0) } }, { missing: true }, { claim: false }]) {
    const { service, calls } = fixture(options);
    await assert.rejects(service.resetPassword({ token, newPassword: password }), { status: 400 });
    assert.equal(calls.revoked.length, 0);
  }
});

test('access guard rejects old access tokens after password reset', async () => {
  const { prisma } = fixture({ user: { authVersion: 1 } });
  const request = { headers: { authorization: 'Bearer test-token' } };
  const context = { switchToHttp: () => ({ getRequest: () => request }) };
  await assert.rejects(new AccessTokenGuard({ verifyAsync: async () => ({ sub: 'user-1', scope: 'access', ver: 0 }) }, prisma).canActivate(context), { status: 401 });
  assert.equal(await new AccessTokenGuard({ verifyAsync: async () => ({ sub: 'user-1', scope: 'access', ver: 1 }) }, prisma).canActivate(context), true);
  assert.equal(request.userId, 'user-1');
});
