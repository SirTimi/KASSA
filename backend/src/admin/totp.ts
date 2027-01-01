import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

// Time-based one-time codes (RFC 6238, as used by Google Authenticator, Authy,
// Microsoft Authenticator and 1Password): SHA-1, 6 digits, 30-second steps.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const STEP_SECONDS = 30;

export function base32Encode(bytes: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(text: string): Buffer {
  let bits = 0, value = 0; const out: number[] = [];
  for (const char of text.toUpperCase().replace(/=+$/, '')) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) throw new Error('Invalid base32');
    value = (value << 5) | index; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export const newTotpSecret = () => base32Encode(randomBytes(20));
export const stepAt = (ms: number) => Math.floor(ms / 1000 / STEP_SECONDS);

export function totpCode(secretBase32: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', base32Decode(secretBase32)).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  const number = ((digest[offset] & 127) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3];
  return String(number % 1_000_000).padStart(6, '0');
}

/**
 * The time step a 6-digit code belongs to, or null when it is wrong.
 * Accepts the current step and one either side (a phone clock up to 30 seconds
 * out). A code at or before `lastStep` is refused, so a code that has been
 * used, or seen over someone's shoulder, cannot be used again.
 */
export function matchTotp(secretBase32: string, code: string, nowMs: number, lastStep: number | null): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = stepAt(nowMs);
  let matched: number | null = null;
  for (const step of [current - 1, current, current + 1]) {
    const expected = Buffer.from(totpCode(secretBase32, step));
    // Every candidate is compared, in constant time, whatever the earlier ones gave.
    if (timingSafeEqual(expected, Buffer.from(code)) && (lastStep === null || step > lastStep) && matched === null) matched = step;
  }
  return matched;
}

export function otpauthUrl(secretBase32: string, accountEmail: string): string {
  const label = encodeURIComponent('KASSA admin:' + accountEmail);
  return 'otpauth://totp/' + label + '?secret=' + secretBase32 + '&issuer=' + encodeURIComponent('KASSA admin') + '&algorithm=SHA1&digits=6&period=30';
}

// Recovery codes: ten characters from an alphabet without look-alikes (no 0/O, 1/I/L), shown as XXXXX-XXXXX.
const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function newRecoveryCode(): string {
  let out = '';
  while (out.length < 10) {
    // 31 symbols: bytes of 248 and above are skipped so every symbol is equally likely.
    for (const byte of randomBytes(16)) if (byte < 248 && out.length < 10) out += RECOVERY_ALPHABET[byte % 31];
  }
  return out.slice(0, 5) + '-' + out.slice(5);
}
export const normaliseRecoveryCode = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const isRecoveryCodeShape = (text: string) => /^[A-Z0-9]{10}$/.test(normaliseRecoveryCode(text)) && !/^\d{6}$/.test(text.trim());
export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

// The authenticator secret is encrypted before it is stored, with a key derived
// from JWT_SECRET, so a copy of the database alone does not yield working codes.
function storageKey(): Buffer {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) throw new Error('JWT_SECRET must be set');
  return Buffer.from(hkdfSync('sha256', secret, 'kassa-admin-two-step', 'totp-secret-v1', 32));
}
export function sealSecret(secretBase32: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', storageKey(), iv);
  const body = Buffer.concat([cipher.update(secretBase32, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
}
/** The stored secret, or null when it cannot be read (for example after JWT_SECRET was changed). */
export function openSecret(sealed: string | null | undefined): string | null {
  if (!sealed) return null;
  try {
    const [version, iv, tag, body] = sealed.split('.');
    if (version !== 'v1' || !iv || !tag || !body) return null;
    const decipher = createDecipheriv('aes-256-gcm', storageKey(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  } catch { return null; }
}
