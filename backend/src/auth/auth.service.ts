import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { compare, hash } from 'bcryptjs';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { LoginDto } from './dto/login.dto';
import { RefreshSessionDto } from './dto/refresh-session.dto';
import { RegisterDto } from './dto/register.dto';
import { DeleteAccountDto } from './dto/delete-account.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ForgotPasswordDto, ResetPasswordDto } from './dto/password-recovery.dto';
import { recoveryConfig, sendRecoveryEmail } from './recovery-email';
import { requiresEmailVerification, verificationEnabled, sendEmailCode, sendSignupNotice, verifyEmailCode } from './email-verification';
import { ConfirmSignupDto } from './dto/confirm-signup.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';

const ACCESS_TOKEN_SECONDS = 15 * 60;
const REMEMBER_DAYS = 30;
const REMEMBER_SECONDS = REMEMBER_DAYS * 24 * 60 * 60;
// Without "Remember me" a sign-in still has to outlive the 15-minute access
// token, or users are logged out mid-shift. It lasts one day at most.
const SESSION_SECONDS = 24 * 60 * 60;

type PublicUser = {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
};

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  private async resultFor(user: PublicUser, rememberMe = false, authVersion = 0) {
    const accessToken = await this.jwt.signAsync({ sub: user.id, scope: 'access', ver: authVersion });
    // Every sign-in gets a refresh session. "Remember me" only sets how long it lasts.
    const refreshSeconds = rememberMe ? REMEMBER_SECONDS : SESSION_SECONDS;

    // The browser receives an opaque random token; the database stores only its hash.
    const refreshToken = randomBytes(32).toString('base64url');
    await this.prisma.$transaction(async tx => {
      // Acquire the user row lock before creating a remembered session. A
      // concurrent reset either invalidates this login or deletes its session.
      const claim = await tx.user.updateMany({ where: { id: user.id, authVersion }, data: { authVersion: { increment: 0 } } });
      if (claim.count !== 1) throw new UnauthorizedException('Password changed; sign in again');
      await tx.authSession.create({
        data: {
          userId: user.id,
          tokenHash: digest(refreshToken),
          expiresAt: new Date(Date.now() + refreshSeconds * 1000),
        },
      });
    });
    return {
      user,
      tokenType: 'Bearer',
      accessToken,
      expiresInSeconds: ACCESS_TOKEN_SECONDS,
      refreshToken,
      refreshExpiresInSeconds: refreshSeconds,
    };
  }

  // Used by staff invitations so a newly invited user is signed in the same way as a login.
  issueSession(user: { id: string; email: string; fullName: string; phone: string | null }) {
    return this.resultFor(user);
  }

  // Checked in place of a real password when no account exists, so "no such
  // email" takes as long to answer as "wrong password".
  private timingHash: Promise<string> | null = null;
  private placeholderHash(): Promise<string> {
    this.timingHash ??= hash(randomBytes(24).toString('hex'), 12);
    return this.timingHash;
  }

  async register(dto: RegisterDto) {
    // With verification on, nobody is signed in until the emailed code is
    // entered, and the answer is the same whether or not the email is taken.
    if (verificationEnabled()) return this.registerUnconfirmed(dto);
    const email = dto.email.trim().toLowerCase();
    const passwordHash = await hash(dto.password, 12);
    try {
      const user = await this.prisma.user.create({
        data: {
          email,
          passwordHash,
          fullName: dto.fullName.trim(),
          phone: dto.phone?.trim() || null,
          emailVerificationRequired: true,
        },
        select: { id: true, email: true, fullName: true, phone: true },
      });
      return { ...await this.resultFor(user), emailVerificationRequired: verificationEnabled() };
    } catch (error: unknown) {
      if ((error as { code?: string })?.code === 'P2002') {
        throw new ConflictException('An account with this email already exists');
      }
      throw error;
    }
  }

  /**
   * Sign-up while email verification is on. The caller always gets the same
   * answer and no session:
   *  - a new email: the account is created unconfirmed and a code is sent;
   *  - an unfinished sign-up (never confirmed, no business): the newest attempt
   *    replaces its details and a code is sent, so an abandoned or hostile
   *    earlier attempt cannot leave its own password on the account;
   *  - an established account: nothing changes and its owner is told by email.
   */
  private async registerUnconfirmed(dto: RegisterDto) {
    const email = dto.email.trim().toLowerCase();
    const passwordHash = await hash(dto.password, 12);
    const answer = {
      pendingVerification: true, emailVerificationRequired: true, email,
      message: 'Enter the 6-digit code we sent to ' + email + ' to finish creating your account. ' +
        'If you already have an account, sign in instead.',
    };
    const find = () => this.prisma.user.findUnique({
      where: { email },
      select: { id: true, passwordHash: true, emailVerifiedAt: true, emailVerificationRequired: true,
        _count: { select: { memberships: true } } },
    });
    let existing = await find();
    // The same amount of password work happens on every path.
    const samePassword = await compare(dto.password, existing?.passwordHash ?? await this.placeholderHash());
    let userId = existing?.id ?? null;
    if (!existing) {
      try {
        const created = await this.prisma.user.create({
          data: { email, passwordHash, fullName: dto.fullName.trim(), phone: dto.phone?.trim() || null, emailVerificationRequired: true },
          select: { id: true },
        });
        userId = created.id;
      } catch (error: unknown) {
        if ((error as { code?: string })?.code !== 'P2002') throw error;
        existing = await find(); // two sign-ups for the same email arrived together
        userId = existing?.id ?? null;
      }
    }
    if (existing) {
      const established = existing.emailVerifiedAt !== null || !existing.emailVerificationRequired ||
        existing._count.memberships > 0;
      if (established) {
        await sendSignupNotice(this.prisma, existing.id);
        return answer;
      }
      if (!samePassword) {
        const account = existing.id;
        await this.prisma.$transaction(async (tx) => {
          const replaced = await tx.user.updateMany({
            where: { id: account, emailVerifiedAt: null, memberships: { none: {} } },
            data: { passwordHash, fullName: dto.fullName.trim(), phone: dto.phone?.trim() || null,
              authVersion: { increment: 1 }, emailCodeHash: null, emailCodeExpiresAt: null },
          });
          if (replaced.count === 1) await tx.authSession.deleteMany({ where: { userId: account } });
        });
      }
    }
    if (userId) {
      // A cooldown or a mail failure must not change the answer; the person can ask again.
      try { await sendEmailCode(this.prisma, userId); } catch { /* same answer either way */ }
    }
    return answer;
  }

  /** Completes a pending sign-up: the email, the password chosen at sign-up and the emailed code. */
  async confirmSignup(dto: ConfirmSignupDto) {
    if (!verificationEnabled()) throw new ForbiddenException('Email verification is not enabled.');
    const invalid = () => new BadRequestException(
      'That code or password is not right, or the code has expired. Send a new code and try again.');
    const user = await this.prisma.user.findUnique({ where: { email: dto.email.trim().toLowerCase() } });
    const passwordOk = await compare(dto.password, user?.passwordHash ?? await this.placeholderHash());
    if (!user || !passwordOk || user.email.endsWith('@accounts.invalid')) throw invalid();
    // Only an account still waiting for its code can be finished here; everyone else signs in normally.
    if (!requiresEmailVerification(user)) throw invalid();
    try {
      await verifyEmailCode(this.prisma, user.id, dto.code);
    } catch (cause) {
      if (cause instanceof BadRequestException) throw invalid();
      throw cause;
    }
    return {
      ...await this.resultFor({ id: user.id, email: user.email, fullName: user.fullName, phone: user.phone }, false, user.authVersion),
      emailVerificationRequired: false,
    };
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.trim().toLowerCase() },
    });
    // The password check runs even when there is no such account, so the two cases take the same time.
    const passwordOk = await compare(dto.password, user?.passwordHash ?? await this.placeholderHash());
    if (!user || !passwordOk) {
      throw new UnauthorizedException('Invalid email or password');
    }
    // Said only to someone who has the right password, so it reveals nothing to a stranger.
    if (user.suspendedAt) {
      throw new ForbiddenException({ message: 'This account has been suspended. Contact KASSA support: chat@kassa.com.ng or +234 906 021 1353.', code: 'ACCOUNT_SUSPENDED' });
    }
    return this.resultFor({
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      phone: user.phone,
    }, dto.rememberMe === true, user.authVersion);
  }

  /**
   * The refresh token that replaces `presented` for this session. It is derived,
   * not random, so several requests refreshing at the same moment (browser tabs,
   * parallel API calls) are all handed the same replacement and none is logged out.
   */
  private nextRefreshToken(sessionId: string, presented: string): string {
    const key = process.env.JWT_SECRET;
    if (!key || key.length < 32) throw new UnauthorizedException('Session refresh is unavailable');
    return createHmac('sha256', key).update('kassa-refresh-rotation:' + sessionId + ':' + presented).digest('base64url');
  }

  /**
   * Issues a new access token and rotates the refresh token.
   *
   * Each refresh hands out a replacement token. The old one keeps working until
   * the client proves it holds the replacement by using it; from then the old
   * one is retired (a 60-second overlap covers requests already on their way).
   * A retired token that turns up later means two parties hold the session, so
   * the session is ended. Apps that ignore the replacement keep working exactly
   * as before, which is what lets older mobile builds stay signed in.
   */
  async refresh(dto: RefreshSessionDto) {
    const presented = digest(dto.refreshToken);
    const expired = () => new UnauthorizedException('Remembered session has expired or was revoked');
    const session = await this.prisma.authSession.findFirst({
      where: { OR: [{ tokenHash: presented }, { nextTokenHash: presented }, { previousTokenHash: presented }] },
      include: {
        user: { select: { id: true, email: true, fullName: true, phone: true, authVersion: true } },
      },
    });
    if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now() ||
        (session.user.email.startsWith('deleted_') && session.user.email.endsWith('@accounts.invalid'))) {
      throw expired();
    }

    let refreshToken: string;
    if (session.tokenHash === presented) {
      // Current token: hand out its replacement and remember which one it is.
      refreshToken = this.nextRefreshToken(session.id, dto.refreshToken);
      const nextTokenHash = digest(refreshToken);
      if (session.nextTokenHash !== nextTokenHash) {
        await this.prisma.authSession.updateMany({
          where: { id: session.id, tokenHash: presented, revokedAt: null }, data: { nextTokenHash },
        });
      }
    } else if (session.nextTokenHash === presented) {
      // The client is using the replacement: it becomes the current token.
      refreshToken = this.nextRefreshToken(session.id, dto.refreshToken);
      const promoted = await this.prisma.authSession.updateMany({
        where: { id: session.id, nextTokenHash: presented, revokedAt: null },
        data: {
          previousTokenHash: session.tokenHash, previousValidUntil: new Date(Date.now() + 60_000),
          tokenHash: presented, nextTokenHash: digest(refreshToken),
        },
      });
      if (promoted.count !== 1) {
        // A parallel request promoted it first; this token is now the current one.
        const now = await this.prisma.authSession.findUnique({ where: { id: session.id }, select: { tokenHash: true, revokedAt: true } });
        if (!now || now.revokedAt || now.tokenHash !== presented) throw expired();
      }
    } else {
      // A token that was already replaced.
      const current = this.nextRefreshToken(session.id, dto.refreshToken);
      const inOverlap = session.previousValidUntil !== null && session.previousValidUntil.getTime() > Date.now();
      if (!inOverlap || digest(current) !== session.tokenHash) {
        await this.prisma.authSession.updateMany({
          where: { id: session.id, revokedAt: null }, data: { revokedAt: new Date() },
        });
        throw expired();
      }
      refreshToken = current;
    }

    // Do not extend the session's absolute expiry during refresh.
    const { authVersion, ...publicUser } = session.user;
    return {
      user: publicUser,
      tokenType: 'Bearer',
      accessToken: await this.jwt.signAsync({ sub: session.user.id, scope: 'access', ver: authVersion }),
      expiresInSeconds: ACCESS_TOKEN_SECONDS,
      refreshToken,
      refreshExpiresInSeconds: Math.max(1, Math.floor((session.expiresAt.getTime() - Date.now()) / 1000)),
      // Lets the web app keep "Remember me" sessions persistent and others tab-length.
      rememberMe: session.expiresAt.getTime() - session.createdAt.getTime() > SESSION_SECONDS * 1000,
    };
  }

  async logout(dto: RefreshSessionDto) {
    const presented = digest(dto.refreshToken);
    await this.prisma.authSession.updateMany({
      // Whichever of the session's tokens the client holds ends the session.
      where: {
        revokedAt: null,
        OR: [{ tokenHash: presented }, { nextTokenHash: presented }, { previousTokenHash: presented }],
      },
      data: { revokedAt: new Date() },
    });
    return { message: 'Signed out' };
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true },
    });
    if (!user || !(await compare(dto.currentPassword, user.passwordHash))) {
      throw new UnauthorizedException('Current password is incorrect');
    }
    if (dto.currentPassword === dto.newPassword ||
        await compare(dto.newPassword, user.passwordHash)) {
      throw new ConflictException('Choose a new password that differs from your current password');
    }
    const nextHash = await hash(dto.newPassword, 12);
    await this.prisma.$transaction(async (tx) => {
      const claim = await tx.user.updateMany({
        where: { id: userId, passwordHash: user.passwordHash },
        data: { passwordHash: nextHash, authVersion: { increment: 1 }, resetTokenHash: null, resetExpiresAt: null, resetIssuedAt: null },
      });
      if (claim.count !== 1) throw new ConflictException('Password changed in another session; sign in again');
      await tx.authSession.deleteMany({ where: { userId } });
    });
    return { changed: true, message: 'Password updated. Sign in again with your new password.' };
  }

  async deleteAccount(userId: string, dto: DeleteAccountDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, passwordHash: true, isPlatformAdmin: true },
    });
    if (!user || (user.email.startsWith('deleted_') && user.email.endsWith('@accounts.invalid')) ||
        !(await compare(dto.password, user.passwordHash))) {
      throw new UnauthorizedException('Current password is incorrect');
    }
    if (user.isPlatformAdmin) {
      throw new ForbiddenException('Platform administrator accounts require a separate managed deletion process');
    }

    // An owner who leaves while staff can still sign in strands the business:
    // nobody could manage roles, billing or settings again. The owner must
    // remove the staff and cancel open invitations first.
    const owned = await this.prisma.businessMembership.findMany({
      where: { userId, role: { name: 'Owner' } },
      select: { businessId: true, business: { select: { name: true } } },
    });
    for (const membership of owned) {
      const [staff, invitations] = await Promise.all([
        this.prisma.businessMembership.count({
          where: {
            businessId: membership.businessId, userId: { not: userId },
            // Staff who already closed their own login cannot sign in and do not block.
            user: { NOT: { email: { endsWith: '@accounts.invalid' } } },
          },
        }),
        this.prisma.staffInvitation.count({
          where: {
            businessId: membership.businessId, acceptedAt: null, revokedAt: null,
            expiresAt: { gt: new Date() },
          },
        }),
      ]);
      if (staff > 0 || invitations > 0) {
        const parts = [
          staff > 0 ? staff + ' staff member' + (staff === 1 ? '' : 's') : '',
          invitations > 0 ? invitations + ' pending invitation' + (invitations === 1 ? '' : 's') : '',
        ].filter(Boolean).join(' and ');
        throw new ConflictException(
          membership.business.name + ' still has ' + parts +
          '. Remove all staff and cancel pending invitations in Staff & Branches before deleting your account.');
      }
    }

    // Retain the pseudonymous user row for referential integrity of financial
    // transactions, membership history, and audit records; never erase businesses.
    // The previous email is freed for a future independent registration.
    const disabledHash = await hash(randomBytes(48).toString('hex'), 12);
    await this.prisma.$transaction(async (tx) => {
      const claim = await tx.user.updateMany({
        where: { id: userId, email: user.email, passwordHash: user.passwordHash },
        data: {
          email: 'deleted_' + userId + '@accounts.invalid',
          passwordHash: disabledHash,
          authVersion: { increment: 1 }, resetTokenHash: null, resetExpiresAt: null, resetIssuedAt: null,
          fullName: 'Deleted Kassa user',
          phone: null,
          emailVerificationRequired: false, emailVerifiedAt: null,
          emailCodeHash: null, emailCodeIssuedAt: null, emailCodeExpiresAt: null,
          emailCodeAttempts: 0, emailCodeWindowAt: null, emailCodeSends: 0,
        },
      });
      if (claim.count !== 1) throw new ConflictException('Account changed during deletion; please retry');
      // Purge persisted remembered sessions; AccessTokenGuard rejects existing
      // access tokens by the deleted_ tombstone email immediately.
      await tx.authSession.deleteMany({ where: { userId } });
    });
    return { closed: true, message: 'Your login is permanently closed. Financial and business records may be retained.' };
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const config = recoveryConfig();
    const generic = { message: 'If an eligible account exists, a password reset email will be sent. Check your inbox and spam folder.' };
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.trim().toLowerCase() },
      select: { id: true, email: true, authVersion: true },
    });
    if (!user || user.email.endsWith('@accounts.invalid')) return generic;
    const now = new Date();
    const token = randomBytes(32).toString('base64url');
    const tokenHash = digest(token);
    // Reserve at most one email per account per minute, including across replicas.
    const claim = await this.prisma.user.updateMany({
      where: { id: user.id, email: user.email, authVersion: user.authVersion, OR: [{ resetIssuedAt: null }, { resetIssuedAt: { lte: new Date(now.getTime() - 60_000) } }] },
      data: { resetTokenHash: tokenHash, resetIssuedAt: now, resetExpiresAt: new Date(now.getTime() + 30 * 60_000) },
    });
    if (claim.count !== 1) return generic;
    try {
      await sendRecoveryEmail(config, user.email, token);
    } catch {
      // No email addresses, reset tokens, provider payloads or credentials in logs.
      Logger.warn('Password recovery email delivery failed', 'AuthService');
      await this.prisma.user.updateMany({ where: { id: user.id, resetTokenHash: tokenHash }, data: { resetTokenHash: null, resetExpiresAt: null } });
    }
    return generic;
  }

  async resetPassword(dto: ResetPasswordDto) {
    if (Buffer.byteLength(dto.newPassword, 'utf8') > 72) throw new BadRequestException('Password must not exceed 72 UTF-8 bytes');
    const tokenHash = digest(dto.token);
    const user = await this.prisma.user.findUnique({
      where: { resetTokenHash: tokenHash },
      select: { id: true, email: true, authVersion: true, resetExpiresAt: true },
    });
    const invalid = () => new BadRequestException('Invalid or expired reset link. Request a new one.');
    if (!user || user.email.endsWith('@accounts.invalid') || !user.resetExpiresAt || user.resetExpiresAt.getTime() <= Date.now()) throw invalid();
    const nextHash = await hash(dto.newPassword, 12);
    await this.prisma.$transaction(async tx => {
      const claimed = await tx.user.updateMany({
        where: { id: user.id, email: user.email, authVersion: user.authVersion, resetTokenHash: tokenHash, resetExpiresAt: { gt: new Date() } },
        data: { passwordHash: nextHash, authVersion: { increment: 1 }, resetTokenHash: null, resetExpiresAt: null, resetIssuedAt: null },
      });
      if (claimed.count !== 1) throw invalid();
      await tx.authSession.deleteMany({ where: { userId: user.id } });
    });
    return { message: 'Password reset successfully. Sign in with your new password.' };
  }

  async sendEmailCode(id: string) { return sendEmailCode(this.prisma, id); }

  async verifyEmailCode(id: string, code: string) { return verifyEmailCode(this.prisma, id, code); }

  async updateProfile(id: string, dto: UpdateProfileDto) {
    const data: { fullName?: string; phone?: string | null } = {};
    if (dto.fullName !== undefined) {
      const fullName = dto.fullName.trim().replace(/\s+/g, ' ');
      if (!fullName) throw new BadRequestException('Enter your full name');
      data.fullName = fullName;
    }
    if (dto.phone !== undefined) {
      const phone = dto.phone.trim();
      const digits = phone.replace(/\D/g, '');
      if (phone && (digits.length < 7 || digits.length > 15)) throw new BadRequestException('Phone number must contain 7–15 digits');
      data.phone = phone || null;
    }
    if (!Object.keys(data).length) throw new BadRequestException('No profile changes provided');
    await this.prisma.user.update({ where: { id }, data });
    return this.getProfile(id);
  }

  async getProfile(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true, email: true, fullName: true, phone: true, createdAt: true, emailVerificationRequired: true, emailVerifiedAt: true },
    });
    if (!user) throw new UnauthorizedException();
    return { ...user, emailVerificationRequired: requiresEmailVerification(user) };
  }
}
