const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// Referral link rules, without a browser.
function loadSource(relativePath) {
  const filename = path.resolve(__dirname, '..', relativePath);
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: filename,
  });
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(require, mod, mod.exports);
  return mod.exports;
}
const referral = loadSource('src/lib/referral.ts');

test('a referral code is accepted however it is typed, and anything else is dropped', () => {
  assert.equal(referral.cleanReferral('k7m2xq4p'), 'K7M2XQ4P');
  assert.equal(referral.cleanReferral('  K7M2XQ4P '), 'K7M2XQ4P');
  for (const bad of ['', 'K7M2XQ4', 'K7M2XQ4PP', 'K7M2XQ0P', 'K7M2XQ1P', 'K7M2XQIP', 'K7M2 Q4P', '<script>', null, undefined, 12345678]) {
    assert.equal(referral.cleanReferral(bad), null, String(bad));
  }
});

test('the referral link points at sign-up on whatever address the site is served from', () => {
  assert.equal(referral.referralLink('https://kassa.com.ng', 'K7M2XQ4P'), 'https://kassa.com.ng/sign-up?ref=K7M2XQ4P');
  assert.equal(referral.referralLink('https://kassa.com.ng/', 'K7M2XQ4P'), 'https://kassa.com.ng/sign-up?ref=K7M2XQ4P');
});

test('a remembered code lasts 30 days and damaged storage is ignored', () => {
  const now = Date.UTC(2026, 11, 28);
  const day = 86_400_000;
  const stored = at => JSON.stringify({ code: 'K7M2XQ4P', at });
  assert.equal(referral.readStoredReferral(stored(now - day), now), 'K7M2XQ4P');
  assert.equal(referral.readStoredReferral(stored(now - 29 * day), now), 'K7M2XQ4P');
  assert.equal(referral.readStoredReferral(stored(now - 31 * day), now), null);
  assert.equal(referral.readStoredReferral(stored(now + 2 * day), now), null); // a clock set wrong, or tampering
  assert.equal(referral.readStoredReferral(JSON.stringify({ code: 'not a code', at: now }), now), null);
  for (const bad of [null, '', 'K7M2XQ4P', '{', '[]', 'null', '{"code":"K7M2XQ4P"}']) {
    assert.equal(referral.readStoredReferral(bad, now), null, String(bad));
  }
});
