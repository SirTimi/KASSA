import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthenticatedRequest } from '../auth/access-token.guard';
import { isAdminRole } from './admin-access';
import { sha256 } from './totp';

export const ADMIN_SESSION_HEADER = 'x-kassa-admin-session';
export const adminSessionToken = (request: { headers: Record<string, unknown> }) => {
  const value = request.headers[ADMIN_SESSION_HEADER];
  return typeof value === 'string' && /^[A-Za-z0-9_-]{40,64}$/.test(value) ? value : null;
};

/** Whether `token` is a live admin-panel session of this user (a code was entered and it has not expired). */
export async function hasAdminSession(prisma: Pick<PrismaService, 'adminSession'>, userId: string, token: string | null): Promise<boolean> {
  if (!token) return false;
  const session = await prisma.adminSession.findUnique({ where: { tokenHash: sha256(token) }, select: { userId: true, expiresAt: true } });
  return !!session && session.userId === userId && session.expiresAt.getTime() > Date.now();
}

/**
 * Second lock on the admin panel, after AccessTokenGuard: the signed-in person
 * must be an administrator who has set up two-step sign-in and entered a code
 * in this browser. The role needed for each action is still checked by the
 * service (requireAdmin).
 */
@Injectable()
export class AdminSessionGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = await this.prisma.user.findUnique({ where: { id: request.userId }, select: { adminRole: true, adminTotpEnrolledAt: true } });
    if (!user || !isAdminRole(user.adminRole)) throw new ForbiddenException('You do not have access to this part of the KASSA admin panel.');
    if (!user.adminTotpEnrolledAt) {
      throw new ForbiddenException({ message: 'Set up two-step sign-in to use the admin panel.', code: 'ADMIN_TWO_STEP_SETUP' });
    }
    if (!await hasAdminSession(this.prisma, request.userId, adminSessionToken(request as unknown as { headers: Record<string, unknown> }))) {
      throw new ForbiddenException({ message: 'Enter the code from your authenticator app to continue.', code: 'ADMIN_TWO_STEP_REQUIRED' });
    }
    return true;
  }
}
