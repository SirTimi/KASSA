import { ForbiddenException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';

// Admin panel roles, lowest to highest. Each role can do everything the roles
// before it can.
//   SUPPORT  read the panel and answer support threads
//   FINANCE  also change plans, prices and subscriptions
//   SUPER    also manage administrators
export const ADMIN_ROLES = ['SUPPORT', 'FINANCE', 'SUPER'] as const;
export type AdminRole = typeof ADMIN_ROLES[number];
export const isAdminRole = (value: unknown): value is AdminRole => (ADMIN_ROLES as readonly unknown[]).includes(value);
export const roleAtLeast = (role: AdminRole, needed: AdminRole) => ADMIN_ROLES.indexOf(role) >= ADMIN_ROLES.indexOf(needed);

export type Admin = { id: string; email: string; fullName: string; role: AdminRole };

/** The signed-in administrator, or a refusal. Checked on the server for every admin request. */
export async function requireAdmin(prisma: Pick<PrismaService, 'user'>, userId: string, needed: AdminRole = 'SUPPORT'): Promise<Admin> {
  const user = await prisma.user.findUnique({
    where: { id: userId }, select: { id: true, email: true, fullName: true, adminRole: true },
  });
  // The same answer whether the person is not an admin at all or lacks the role: nothing to probe.
  if (!user || !isAdminRole(user.adminRole) || !roleAtLeast(user.adminRole, needed)) {
    throw new ForbiddenException('You do not have access to this part of the KASSA admin panel.');
  }
  return { id: user.id, email: user.email, fullName: user.fullName, role: user.adminRole };
}
