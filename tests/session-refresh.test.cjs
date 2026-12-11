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
