import { BadRequestException, ForbiddenException, HttpException, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { PrismaService } from '../prisma/prisma.service';
import { smtpConfig, sendSmtpEmail } from './smtp-email';

export const ALLOW_UNVERIFIED_EMAIL = 'kassa:allow-unverified-email';
export function verificationEnabled() {
  return process.env.KASSA_EMAIL_VERIFICATION_ENABLED === 'true';
}
export function requiresEmailVerification(user: { emailVerificationRequired?: boolean; emailVerifiedAt?: Date | null }) {
  return verificationEnabled() && user.emailVerificationRequired === true && !user.emailVerifiedAt;
}

type ChallengeIdentity = { id: string; email: string; authVersion: number };
function codeHash(user: ChallengeIdentity, issuedAt: Date, code: string) {
  const key = process.env.JWT_SECRET;
  if (!key || key.length < 32) throw new ServiceUnavailableException('Email verification is temporarily unavailable.');
  return createHmac('sha256', key).update(JSON.stringify(['kassa-email-code-v1', user.id, user.email, user.authVersion, issuedAt.toISOString(), code])).digest('hex');
}
const invalidCode = () => new BadRequestException('Invalid or expired verification code. Request a new code if needed.');

export async function sendEmailCode(prisma: PrismaService, userId: string) {
  if (!verificationEnabled()) throw new ForbiddenException('Email verification is not enabled.');
  const user = await prisma.user.findUnique({ where: { id: userId }, select: {
    id: true, email: true, authVersion: true, emailVerificationRequired: true, emailVerifiedAt: true,
    emailCodeIssuedAt: true, emailCodeWindowAt: true, emailCodeSends: true,
  } });
  if (!user || user.email.endsWith('@accounts.invalid')) throw new UnauthorizedException();
  if (!requiresEmailVerification(user)) return { verified: true, message: 'Email verification is not required for this account.' };
  const config = smtpConfig();
  const now = new Date();
  if (user.emailCodeIssuedAt && now.getTime() - user.emailCodeIssuedAt.getTime() < 60_000) throw new HttpException('Please wait at least 60 seconds before requesting another code.', 429);
  const withinWindow = user.emailCodeWindowAt !== null && now.getTime() - user.emailCodeWindowAt.getTime() < 3_600_000;
  if (withinWindow && user.emailCodeSends >= 5) throw new HttpException('Too many code requests. Try again later.', 429);
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const digest = codeHash(user, now, code);
  const claim = await prisma.user.updateMany({
    where: { id: user.id, email: user.email, authVersion: user.authVersion, emailVerifiedAt: null,
      emailCodeIssuedAt: user.emailCodeIssuedAt, emailCodeWindowAt: user.emailCodeWindowAt, emailCodeSends: user.emailCodeSends },
    data: { emailCodeHash: digest, emailCodeIssuedAt: now, emailCodeExpiresAt: new Date(now.getTime() + 600_000), emailCodeAttempts: 0,
      emailCodeWindowAt: withinWindow ? user.emailCodeWindowAt : now, emailCodeSends: withinWindow ? user.emailCodeSends + 1 : 1 },
  });
  if (claim.count !== 1) throw new HttpException('A code request is already in progress. Try again later.', 429);
  try {
    await sendSmtpEmail(config, user.email, 'Your KASSA verification code',
      'Your KASSA verification code is: ' + code + '\n\nIt expires in 10 minutes. Do not share it with anyone. If you did not create this account, ignore this message.');
  } catch {
    Logger.warn('Verification email delivery failed', 'EmailVerification');
    throw new ServiceUnavailableException('Could not send the code. Wait a minute and try again.');
  }
  return { verified: false, message: 'Verification code sent. Check your inbox and spam folder.', expiresInSeconds: 600, resendAfterSeconds: 60 };
}

/**
 * Tells the owner of an established account that someone tried to sign up with
 * their email address. It shares the code limits (one a minute, five an hour),
 * so it cannot be used to flood an inbox, and it never throws: sign-up has to
 * answer the same way whatever happens here.
 */
export async function sendSignupNotice(prisma: PrismaService, userId: string): Promise<void> {
  try {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: {
      id: true, email: true, emailCodeIssuedAt: true, emailCodeWindowAt: true, emailCodeSends: true, emailCodeExpiresAt: true,
    } });
    if (!user || user.email.endsWith('@accounts.invalid')) return;
    const now = new Date();
    // A code this person is in the middle of entering must not be disturbed.
    if (user.emailCodeExpiresAt && user.emailCodeExpiresAt > now) return;
    if (user.emailCodeIssuedAt && now.getTime() - user.emailCodeIssuedAt.getTime() < 60_000) return;
    const withinWindow = user.emailCodeWindowAt !== null && now.getTime() - user.emailCodeWindowAt.getTime() < 3_600_000;
    if (withinWindow && user.emailCodeSends >= 5) return;
    const config = smtpConfig();
    const claim = await prisma.user.updateMany({
      where: { id: user.id, emailCodeIssuedAt: user.emailCodeIssuedAt, emailCodeWindowAt: user.emailCodeWindowAt, emailCodeSends: user.emailCodeSends },
      data: { emailCodeIssuedAt: now, emailCodeWindowAt: withinWindow ? user.emailCodeWindowAt : now, emailCodeSends: withinWindow ? user.emailCodeSends + 1 : 1 },
    });
    if (claim.count !== 1) return;
    await sendSmtpEmail(config, user.email, 'You already have a KASSA account',
      'Someone tried to create a KASSA account with this email address, but you already have one.\n\n' +
      'If that was you, sign in with your existing password, or use "Forgot password" on the sign-in page.\n' +
      'If it was not you, you can ignore this message. Nothing about your account has changed.');
  } catch {
    Logger.warn('Sign-up notice delivery failed', 'EmailVerification');
  }
}

export async function verifyEmailCode(prisma: PrismaService, userId: string, code: string) {
  if (!verificationEnabled()) throw new ForbiddenException('Email verification is not enabled.');
  if (!/^\d{6}$/.test(code)) throw invalidCode();
  const user = await prisma.user.findUnique({ where: { id: userId }, select: {
    id: true, email: true, authVersion: true, emailVerificationRequired: true, emailVerifiedAt: true,
    emailCodeHash: true, emailCodeIssuedAt: true, emailCodeExpiresAt: true,
  } });
  if (!user || user.email.endsWith('@accounts.invalid')) throw new UnauthorizedException();
  if (!requiresEmailVerification(user)) return { verified: true };
  const now = new Date();
  if (!user.emailCodeHash || !user.emailCodeIssuedAt || !user.emailCodeExpiresAt || user.emailCodeExpiresAt <= now) throw invalidCode();
  const scope = { id: user.id, email: user.email, authVersion: user.authVersion, emailVerifiedAt: null,
    emailCodeHash: user.emailCodeHash, emailCodeIssuedAt: user.emailCodeIssuedAt, emailCodeExpiresAt: { gt: now } };
  // Atomically reserve each attempt before comparing, including across replicas.
  const attempt = await prisma.user.updateMany({ where: { ...scope, emailCodeAttempts: { lt: 5 } }, data: { emailCodeAttempts: { increment: 1 } } });
  if (attempt.count !== 1) throw invalidCode();
  const expected = Buffer.from(user.emailCodeHash, 'hex');
  const supplied = Buffer.from(codeHash(user, user.emailCodeIssuedAt, code), 'hex');
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) throw invalidCode();
  const claim = await prisma.user.updateMany({ where: { ...scope, emailCodeExpiresAt: { gt: new Date() } },
    data: { emailVerifiedAt: new Date(), emailCodeHash: null, emailCodeExpiresAt: null, emailCodeAttempts: 0 } });
  if (claim.count !== 1) throw invalidCode();
  return { verified: true };
}
