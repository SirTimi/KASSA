import { randomInt } from 'node:crypto';

// Letters and digits that cannot be mistaken for each other when read aloud or
// typed from a flyer (no 0/O, 1/I/L).
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const REFERRAL_CODE_LENGTH = 8;

export function newReferralCode(): string {
  let code = '';
  for (let i = 0; i < REFERRAL_CODE_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

/** The code as stored, or null when what was typed cannot be a KASSA code. */
export function cleanReferralCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return new RegExp('^[' + ALPHABET + ']{' + REFERRAL_CODE_LENGTH + '}$').test(code) ? code : null;
}
