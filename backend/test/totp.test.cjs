const test = require('node:test');
const assert = require('node:assert/strict');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-secret-of-at-least-thirty-two-characters';
const totp = require('../src/admin/totp');

// RFC 6238 appendix B, SHA-1 rows, last six digits. Secret is ASCII "12345678901234567890".
const RFC_SECRET = totp.base32Encode(Buffer.from('12345678901234567890'));

test('codes match the RFC 6238 test vectors', () => {
  assert.equal(RFC_SECRET, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']]) {
    assert.equal(totp.totpCode(RFC_SECRET, totp.stepAt(seconds * 1000)), code);
  }
});
test('base32 round-trips, and a new secret is 160 bits', () => {
  const secret = totp.newTotpSecret();
  assert.match(secret, /^[A-Z2-7]{32}$/);
  assert.equal(totp.base32Decode(secret).length, 20);
  assert.equal(totp.base32Encode(totp.base32Decode(secret)), secret);
  assert.notEqual(totp.newTotpSecret(), secret);
});
test('a code is accepted one step either side, and never twice', () => {
  const now = 1_800_000_000_000, step = totp.stepAt(now);
  for (const offset of [-1, 0, 1]) assert.equal(totp.matchTotp(RFC_SECRET, totp.totpCode(RFC_SECRET, step + offset), now, null), step + offset);
  for (const offset of [-2, 2, 50]) assert.equal(totp.matchTotp(RFC_SECRET, totp.totpCode(RFC_SECRET, step + offset), now, null), null);
  const code = totp.totpCode(RFC_SECRET, step);
  assert.equal(totp.matchTotp(RFC_SECRET, code, now, step), null, 'the same code again');
  assert.equal(totp.matchTotp(RFC_SECRET, totp.totpCode(RFC_SECRET, step - 1), now, step), null, 'an older code after a newer one');
  assert.equal(totp.matchTotp(RFC_SECRET, totp.totpCode(RFC_SECRET, step + 1), now, step), step + 1);
  for (const junk of ['', '12345', '1234567', 'abcdef', '12 345', ' 123456']) assert.equal(totp.matchTotp(RFC_SECRET, junk, now, null), null);
});
test('the stored secret is encrypted, different each time, and unreadable if altered or the key changes', () => {
  const sealed = totp.sealSecret(RFC_SECRET);
  assert.match(sealed, /^v1\./);
  assert.ok(!sealed.includes(RFC_SECRET) && sealed.length <= 200);
  assert.notEqual(totp.sealSecret(RFC_SECRET), sealed);
  assert.equal(totp.openSecret(sealed), RFC_SECRET);
  assert.equal(totp.openSecret(sealed.slice(0, -2) + 'AA'), null);
  assert.equal(totp.openSecret(null), null);
  assert.equal(totp.openSecret('plain-text'), null);
  const kept = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'a-different-secret-of-at-least-thirty-two-characters';
  try { assert.equal(totp.openSecret(sealed), null); } finally { process.env.JWT_SECRET = kept; }
});
test('recovery codes have no look-alike characters and are told apart from 6-digit codes', () => {
  const codes = Array.from({ length: 200 }, totp.newRecoveryCode);
  assert.ok(codes.every(code => /^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/.test(code)));
  assert.equal(new Set(codes).size, 200);
  assert.equal(totp.normaliseRecoveryCode(' abcde-fgh23 '), 'ABCDEFGH23');
  assert.equal(totp.isRecoveryCodeShape('abcde fgh23'), true);
  assert.equal(totp.isRecoveryCodeShape('123456'), false);
  assert.equal(totp.isRecoveryCodeShape('ABCDE-FGH2'), false);
});
test('the QR link names KASSA admin and the account', () => {
  const url = totp.otpauthUrl(RFC_SECRET, 'ada+test@example.com');
  assert.ok(url.startsWith('otpauth://totp/KASSA%20admin%3Aada%2Btest%40example.com?secret=' + RFC_SECRET + '&issuer=KASSA%20admin'));
});
