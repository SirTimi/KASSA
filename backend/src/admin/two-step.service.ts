import { randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { Prisma } from '../generated/prisma/client';
import { requireAdmin } from './admin-access';
import { hasAdminSession } from './admin-session.guard';
import { isRecoveryCodeShape, matchTotp, newRecoveryCode, newTotpSecret, normaliseRecoveryCode, openSecret, otpauthUrl, sealSecret, sha256 } from './totp';

export const ADMIN_SESSION_HOURS = 12;
const RECOVERY_CODES = 10;
const MAX_WRONG_CODES = 5;
const LOCK_MINUTES = 15;

type Tx = Prisma.TransactionClient;

/** Removes every trace of a person's two-step sign-in: secret, recovery codes and open panel sessions. */
export async function clearTwoStep(tx: Tx, userId: string) {
  await tx.adminSession.deleteMany({ where: { userId } });
  await tx.adminRecoveryCode.deleteMany({ where: { userId } });
  await tx.user.update({ where: { id: userId }, data: {
    adminTotpSecret: null, adminTotpPendingSecret: null, adminTotpEnrolledAt: null, adminTotpLastStep: null, adminTotpFailedCount: 0, adminTotpLockedUntil: null,
  } });
}

@Injectable()
export class TwoStepService implements OnModuleInit {
  private readonly logger = new Logger('AdminTwoStep');
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Way back in for an administrator who has lost both their phone and their
   * recovery codes when no other super admin can reset them.
   * KASSA_RESET_ADMIN_TWO_STEP="email" or "email#anything": on start-up that
   * administrator's two-step sign-in is cleared, once for each distinct value,
   * so leaving the setting in place does not clear it again after they set it
   * up anew. Whoever can set this can already change the service, so it grants
   * nothing new.
   */
  async onModuleInit() {
    const value = (process.env.KASSA_RESET_ADMIN_TWO_STEP ?? '').trim();
    if (!value) return;
    try {
      const email = value.split('#')[0].trim().toLowerCase();
      const marker = 'env:' + sha256(value);
      if (await this.prisma.adminAuditLog.count({ where: { action: 'two-step.env-reset', reason: marker } })) return;
      const user = await this.prisma.user.findUnique({ where: { email }, select: { id: true, email: true, adminRole: true } });
      if (!user || !user.adminRole) { this.logger.warn('KASSA_RESET_ADMIN_TWO_STEP names no administrator; nothing was reset.'); return; }
      await this.prisma.$transaction(async tx => {
        await clearTwoStep(tx, user.id);
        await tx.adminAuditLog.create({ data: { adminUserId: null, adminEmail: 'system', action: 'two-step.env-reset', targetType: 'user', targetId: user.id,
          summary: 'Two-step sign-in reset from KASSA_RESET_ADMIN_TWO_STEP for ' + user.email, reason: marker } });
      });
      this.logger.log('Two-step sign-in was reset for one administrator.');
    } catch (error) {
      this.logger.warn('Two-step reset could not be applied: ' + (error instanceof Error ? error.message : 'unknown error'));
    }
  }

  async state(userId: string, sessionToken: string | null) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { adminTotpEnrolledAt: true } });
    const enrolled = !!user?.adminTotpEnrolledAt;
    return { enrolled, verified: enrolled && await hasAdminSession(this.prisma, userId, sessionToken) };
  }

  /** First step of setting up: a new secret to add to the authenticator app. Nothing is switched on until a code proves it was added. */
  async beginSetup(userId: string) {
    const admin = await requireAdmin(this.prisma, userId);
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { adminTotpEnrolledAt: true } });
    if (user?.adminTotpEnrolledAt) throw new ConflictException('Two-step sign-in is already set up on this account. A super admin can reset it if you have lost your phone.');
    const secret = newTotpSecret();
    await this.prisma.user.update({ where: { id: userId }, data: { adminTotpPendingSecret: sealSecret(secret) } });
    return { secret, otpauthUrl: otpauthUrl(secret, admin.email) };
  }

  private async openSession(tx: Tx, userId: string) {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + ADMIN_SESSION_HOURS * 3_600_000);
    await tx.adminSession.deleteMany({ where: { userId, expiresAt: { lt: new Date() } } });
    await tx.adminSession.create({ data: { userId, tokenHash: sha256(token), expiresAt } });
    return { sessionToken: token, expiresAt: expiresAt.toISOString() };
  }

  /** Second step of setting up: the first code. Switches two-step sign-in on and hands out the recovery codes, once. */
  async confirmSetup(userId: string, codeInput: unknown) {
    const admin = await requireAdmin(this.prisma, userId);
    const code = typeof codeInput === 'string' ? codeInput.replace(/\s/g, '') : '';
    return this.prisma.$transaction(async tx => {
      const user = await tx.user.findUnique({ where: { id: userId }, select: { adminTotpEnrolledAt: true, adminTotpPendingSecret: true } });
      if (user?.adminTotpEnrolledAt) throw new ConflictException('Two-step sign-in is already set up on this account.');
      const secret = openSecret(user?.adminTotpPendingSecret);
      if (!secret) throw new ConflictException('Start the setup again to get a new QR code.');
      const step = matchTotp(secret, code, Date.now(), null);
      if (step === null) throw new BadRequestException('That code is not right. Check the time on your phone is set automatically, then enter the newest 6-digit code.');
      const recoveryCodes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
      await tx.adminRecoveryCode.deleteMany({ where: { userId } });
      await tx.adminRecoveryCode.createMany({ data: recoveryCodes.map(item => ({ userId, codeHash: sha256(normaliseRecoveryCode(item)) })) });
      await tx.user.update({ where: { id: userId }, data: {
        adminTotpSecret: sealSecret(secret), adminTotpPendingSecret: null, adminTotpEnrolledAt: new Date(), adminTotpLastStep: step, adminTotpFailedCount: 0, adminTotpLockedUntil: null,
      } });
      await tx.adminAuditLog.create({ data: { adminUserId: admin.id, adminEmail: admin.email, action: 'two-step.setup', targetType: 'user', targetId: admin.id,
        summary: admin.email + ' set up two-step sign-in' } });
      return { ...(await this.openSession(tx, userId)), recoveryCodes };
    });
  }

  /** Opens the admin panel in this browser with a 6-digit code, or with a one-time recovery code. */
  async verify(userId: string, codeInput: unknown) {
    const admin = await requireAdmin(this.prisma, userId);
    const typed = typeof codeInput === 'string' ? codeInput.trim() : '';
    const outcome = await this.prisma.$transaction(async tx => {
      // The row is locked so two guesses at once cannot both slip under the limit.
      await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: userId }, select: {
        adminTotpSecret: true, adminTotpEnrolledAt: true, adminTotpLastStep: true, adminTotpFailedCount: true, adminTotpLockedUntil: true } });
      if (!user?.adminTotpEnrolledAt) return { error: new ForbiddenException({ message: 'Set up two-step sign-in to use the admin panel.', code: 'ADMIN_TWO_STEP_SETUP' }) };
      const now = Date.now();
      if (user.adminTotpLockedUntil && user.adminTotpLockedUntil.getTime() > now) {
        const minutes = Math.max(1, Math.ceil((user.adminTotpLockedUntil.getTime() - now) / 60_000));
        return { error: new HttpException('Too many wrong codes. Try again in ' + minutes + (minutes === 1 ? ' minute.' : ' minutes.'), 429) };
      }
      const secret = openSecret(user.adminTotpSecret);
      let step: number | null = null, recoveryId: string | null = null;
      if (/^\d{6}$/.test(typed.replace(/\s/g, ''))) {
        step = secret ? matchTotp(secret, typed.replace(/\s/g, ''), now, user.adminTotpLastStep) : null;
      } else if (isRecoveryCodeShape(typed)) {
        const found = await tx.adminRecoveryCode.findFirst({ where: { userId, usedAt: null, codeHash: sha256(normaliseRecoveryCode(typed)) }, select: { id: true } });
        recoveryId = found?.id ?? null;
      }
      if (step === null && recoveryId === null) {
        const failed = user.adminTotpFailedCount + 1;
        const lock = failed >= MAX_WRONG_CODES;
        await tx.user.update({ where: { id: userId }, data: { adminTotpFailedCount: lock ? 0 : failed, adminTotpLockedUntil: lock ? new Date(now + LOCK_MINUTES * 60_000) : null } });
        if (lock) {
          await tx.adminAuditLog.create({ data: { adminUserId: admin.id, adminEmail: admin.email, action: 'two-step.locked', targetType: 'user', targetId: admin.id,
            summary: MAX_WRONG_CODES + ' wrong two-step codes for ' + admin.email + '; locked for ' + LOCK_MINUTES + ' minutes' } });
        }
        return { error: lock ? new HttpException('Too many wrong codes. Try again in ' + LOCK_MINUTES + ' minutes.', 429)
          : new BadRequestException('That code is not right. Enter the newest 6-digit code from your authenticator app, or one of your recovery codes.') };
      }
      let recoveryCodesLeft: number | null = null;
      if (recoveryId) {
        await tx.adminRecoveryCode.update({ where: { id: recoveryId }, data: { usedAt: new Date() } });
        recoveryCodesLeft = await tx.adminRecoveryCode.count({ where: { userId, usedAt: null } });
        await tx.adminAuditLog.create({ data: { adminUserId: admin.id, adminEmail: admin.email, action: 'two-step.recovery-code', targetType: 'user', targetId: admin.id,
          summary: admin.email + ' opened the panel with a recovery code (' + recoveryCodesLeft + ' left)' } });
      }
      await tx.user.update({ where: { id: userId }, data: { adminTotpFailedCount: 0, adminTotpLockedUntil: null, ...(step !== null ? { adminTotpLastStep: step } : {}) } });
      return { result: { ...(await this.openSession(tx, userId)), recoveryCodesLeft } };
    });
    // Thrown outside the transaction so the count of wrong codes is kept.
    if ('error' in outcome) throw outcome.error;
    return outcome.result;
  }

  /** Closes the admin panel in this browser. The KASSA account stays signed in. */
  async lock(userId: string, sessionToken: string | null) {
    if (sessionToken) await this.prisma.adminSession.deleteMany({ where: { userId, tokenHash: sha256(sessionToken) } });
    return { locked: true };
  }
}
