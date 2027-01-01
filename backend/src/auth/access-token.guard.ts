import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { ALLOW_UNVERIFIED_EMAIL, requiresEmailVerification } from './email-verification';

export type AuthenticatedRequest = Request & { userId: string };

@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const parts = request.headers.authorization?.split(' ');
    if (!parts || parts.length !== 2 || parts[0] !== 'Bearer' || !parts[1]) {
      throw new UnauthorizedException('Bearer token required');
    }

    let verificationRequired = false;
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string; scope: string; ver?: number }>(parts[1]);
      if (payload.scope !== 'access' || !payload.sub) throw new Error('Invalid token scope');
      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        select: { id: true, email: true, authVersion: true, emailVerificationRequired: true, emailVerifiedAt: true, suspendedAt: true },
      });
      if (!user || (user.email.startsWith('deleted_') && user.email.endsWith('@accounts.invalid'))) throw new Error('Account is closed');
      if ((payload.ver ?? 0) !== user.authVersion) throw new Error('Session revoked');
      if (user.suspendedAt) throw new Error('Account is suspended');
      request.userId = user.id;
      verificationRequired = requiresEmailVerification(user);
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }
    if (verificationRequired && !Reflect.getMetadata(ALLOW_UNVERIFIED_EMAIL, context.getClass())) {
      throw new ForbiddenException({ message: 'Verify your email address before continuing.', code: 'EMAIL_VERIFICATION_REQUIRED' });
    }
    return true;
  }
}
