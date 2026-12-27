const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { NextRequest } = require('next/server');

// Exercise the actual server helper and proxy without a running Next server.
function loadSource(relativePath, aliases = {}) {
  const filename = path.resolve(__dirname, '..', relativePath);
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: filename,
  });
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(
    name => Object.hasOwn(aliases, name) ? aliases[name] : require(name), mod, mod.exports,
  );
  return mod.exports;
}
const server = loadSource('src/lib/kassa-server.ts');
const { proxy } = loadSource('src/proxy.ts', { '@/lib/kassa-server': server });
const { authenticatedRead, SESSION_COOKIE, REMEMBER_COOKIE } = server;
const token = 'header.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now()/1000)+900 })).toString('base64url') + '.signature';
const remembered = 'test-only-remembered-token';
const request = (pathname = '/api/auth/me') => new NextRequest('http://localhost:3000' + pathname, { headers: { cookie: REMEMBER_COOKIE + '=' + remembered } });
const json = (body,status) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

for (const status of [200, 201]) {
  test('proxy restores remembered session on HTTP ' + status, async t => {
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      assert.ok(url.endsWith('/auth/refresh'));
      assert.deepEqual(JSON.parse(options.body), { refreshToken: remembered });
      return json({ accessToken: token, expiresInSeconds: 900 }, status);
    });
    const req = request();
    const result = await proxy(req);
    assert.equal(req.cookies.get(SESSION_COOKIE)?.value, token);
    assert.equal(result.cookies.get(SESSION_COOKIE)?.value, token);
    assert.equal(result.cookies.get(SESSION_COOKIE)?.httpOnly, true);
    assert.equal(result.cookies.get(REMEMBER_COOKIE), undefined);
  });
  test('authenticated read accepts HTTP ' + status + ' then checks actual access', async t => {
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      calls++;
      if (url.endsWith('/auth/refresh')) return json({ accessToken: token, expiresInSeconds: 900 }, status);
      assert.ok(url.endsWith('/auth/me'));
      assert.equal(options.headers.Authorization, 'Bearer ' + token);
      return json({ id: 'fixture-owner' }, 200);
    });
    const result = await authenticatedRead(request(), '/auth/me');
    assert.equal(calls, 2);
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { id: 'fixture-owner' });
    assert.equal(result.cookies.get(SESSION_COOKIE)?.value, token);
    assert.equal(result.cookies.get(SESSION_COOKIE)?.httpOnly, true);
  });
}
test('temporary refresh failure preserves remembered cookie in both paths', async t => {
  t.mock.method(globalThis, 'fetch', async () => json({ message: 'Unavailable' }, 503));
  const p = await proxy(request());
  const r = await authenticatedRead(request(), '/auth/me');
  assert.equal(r.status, 503);
  for (const result of [p, r]) {
    assert.equal(result.cookies.get(REMEMBER_COOKIE), undefined);
    assert.equal(result.cookies.get(SESSION_COOKIE), undefined);
  }
});
test('revoked remembered session is cleared in both paths', async t => {
  t.mock.method(globalThis, 'fetch', async () => json({ message: 'Revoked' }, 401));
  const req = request();
  const p = await proxy(req);
  const r = await authenticatedRead(request(), '/auth/me');
  assert.equal(r.status, 401);
  assert.equal(req.cookies.get(REMEMBER_COOKIE), undefined);
  for (const result of [p, r]) {
    assert.equal(result.cookies.get(REMEMBER_COOKIE)?.value, '');
    assert.equal(result.cookies.get(SESSION_COOKIE)?.value, '');
  }
});
test('a success response without a valid token cannot restore a session', async t => {
  t.mock.method(globalThis, 'fetch', async () => json({ message: 'Incomplete' }, 201));
  const p = await proxy(request());
  const r = await authenticatedRead(request(), '/auth/me');
  assert.equal(r.status, 503);
  assert.equal(p.cookies.get(SESSION_COOKIE), undefined);
  assert.equal(r.cookies.get(SESSION_COOKIE), undefined);
});


// Registration has a longer budget for a cold API instance, but unrelated calls
// keep the existing 15-second timeout. Never replay a timed-out account write.
const { POST: authPost } = loadSource('src/app/api/auth/[action]/route.ts', { '@/lib/kassa-server': server });
const registrationRequest = () => new NextRequest('http://localhost:3000/api/auth/register', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'owner@example.test', fullName: 'Test owner', password: 'test-only-password' }),
});
test('registration allows 30 seconds and returns only safe account details', async t => {
  const timers = [];
  const signal = new AbortController().signal;
  t.mock.method(AbortSignal, 'timeout', ms => { timers.push(ms); return signal; });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.endsWith('/auth/register'));
    assert.equal(options.signal, signal);
    return json({ accessToken: token, emailVerificationRequired: false }, 201);
  });
  const response = await authPost(registrationRequest(), { params: Promise.resolve({ action: 'register' }) });
  assert.deepEqual(timers, [30000]);
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { emailVerificationRequired: false });
  assert.equal(response.cookies.get(SESSION_COOKIE)?.httpOnly, true);
});
test('ambiguous registration failure tells user to sign in without replaying the request', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw new DOMException('timeout', 'TimeoutError'); });
  const response = await authPost(registrationRequest(), { params: Promise.resolve({ action: 'register' }) });
  assert.equal(calls, 1);
  assert.equal(response.status, 502);
  const body = await response.json();
  assert.equal(body.code, 'REGISTRATION_UNCONFIRMED');
  assert.match(body.message, /signing in/);
  assert.doesNotMatch(body.message, /NestJS/);
  assert.equal(response.cookies.get(SESSION_COOKIE), undefined);
});
test('default API request keeps 15-second timeout and production error is customer-friendly', async t => {
  const timers = [];
  t.mock.method(AbortSignal, 'timeout', ms => { timers.push(ms); return new AbortController().signal; });
  t.mock.method(globalThis, 'fetch', async () => json({ status: 'ok' }, 200));
  await server.forwardToBackend('/health');
  assert.deepEqual(timers, [15000]);
  assert.doesNotMatch((await server.upstreamError().json()).message, /NestJS/);
});
test('profit subscription message is distinguished from permissions and other failures', () => {
  const { profitAccessError } = loadSource('src/lib/profit-access.ts');
  const subscription = { message: 'Gross-profit overview requires a higher active KASSA subscription plan.' };
  assert.equal(profitAccessError(403, subscription), 'subscription');
  assert.equal(profitAccessError(403, { message: 'Access denied' }), 'permission');
  assert.equal(profitAccessError(403, { code: 'EMAIL_VERIFICATION_REQUIRED' }), 'permission');
  assert.equal(profitAccessError(502, subscription), 'unavailable');
  assert.equal(profitAccessError(403, null), 'permission');
});

// ---- Refresh-token rotation ----
const replacement = 'replacement-refresh-token-0123456789abcdef-0123456789';
test('proxy stores the replacement refresh token with the lifetime of the original sign-in', async t => {
  for (const [rememberMe, expectedMaxAge] of [[true, 86400], [false, undefined]]) {
    t.mock.method(globalThis, 'fetch', async () =>
      json({ accessToken: token, expiresInSeconds: 900, refreshToken: replacement, refreshExpiresInSeconds: 86400, rememberMe }, 201));
    const req = request();
    const result = await proxy(req);
    // The same request already carries the replacement (for example a sign-out handled next).
    assert.equal(req.cookies.get(REMEMBER_COOKIE)?.value, replacement);
    const cookie = result.cookies.get(REMEMBER_COOKIE);
    assert.equal(cookie?.value, replacement);
    assert.equal(cookie?.httpOnly, true);
    assert.equal(cookie?.sameSite, 'lax');
    // "Remember me" stays persistent; an ordinary sign-in still ends with the browser.
    assert.equal(cookie?.maxAge, expectedMaxAge);
    assert.equal(result.cookies.get(SESSION_COOKIE)?.value, token);
    t.mock.restoreAll();
  }
});

test('an API that sends no replacement, or echoes the same token, leaves the cookie alone', async t => {
  for (const extra of [{}, { refreshToken: remembered }, { refreshToken: 'short' }, { refreshToken: 12345 }]) {
    t.mock.method(globalThis, 'fetch', async () => json({ accessToken: token, expiresInSeconds: 900, ...extra }, 201));
    const req = request();
    const result = await proxy(req);
    assert.equal(req.cookies.get(REMEMBER_COOKIE)?.value, remembered);
    assert.equal(result.cookies.get(REMEMBER_COOKIE), undefined);
    assert.equal(result.cookies.get(SESSION_COOKIE)?.value, token);
    t.mock.restoreAll();
  }
});

test('authenticated read also stores the replacement refresh token', async t => {
  t.mock.method(globalThis, 'fetch', async (url) => String(url).endsWith('/auth/refresh')
    ? json({ accessToken: token, expiresInSeconds: 900, refreshToken: replacement, refreshExpiresInSeconds: 3600, rememberMe: true }, 201)
    : json({ id: 'user-1' }, 200));
  const result = await authenticatedRead(request(), '/auth/me');
  assert.equal(result.status, 200);
  assert.equal(result.cookies.get(REMEMBER_COOKIE)?.value, replacement);
  assert.equal(result.cookies.get(REMEMBER_COOKIE)?.maxAge, 3600);
  assert.equal(result.cookies.get(SESSION_COOKIE)?.value, token);
});
