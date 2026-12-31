import { ADMIN_ROLES, type AdminRole } from './admin-access';

// Rules for changing who is an administrator, kept apart from the database so
// they can be tested on their own.

export const ROLE_NAMES: Record<AdminRole, string> = { SUPPORT: 'Support', FINANCE: 'Finance', SUPER: 'Super admin' };
export const isDeletedAccount = (email: string) => email.startsWith('deleted_') && email.endsWith('@accounts.invalid');

type Person = { id: string; email: string; adminRole: string | null; emailVerificationRequired?: boolean; emailVerifiedAt?: Date | null };

/**
 * Whether `actor` may set `target`'s role to `next` (null removes admin access).
 * `superAdmins` is how many super admins exist right now.
 * Returns null when allowed, or the reason in plain words.
 */
export function teamChangeProblem(actorId: string, target: Person, next: AdminRole | null, superAdmins: number): string | null {
  if (next !== null && !(ADMIN_ROLES as readonly string[]).includes(next)) return 'Choose a role: Support, Finance or Super admin.';
  // Nobody edits their own access: it stops a slip that locks the panel, and a
  // second super admin is needed to lower or remove a super admin.
  if (target.id === actorId) return 'You cannot change or remove your own admin access. Ask another super admin.';
  if (isDeletedAccount(target.email)) return 'That account has been deleted.';
  if ((target.adminRole ?? null) === next) {
    return next === null ? 'That account is not an administrator.' : 'That account already has the ' + ROLE_NAMES[next] + ' role.';
  }
  // An address somebody typed at sign-up but never proved they own must not be handed the panel.
  if (next !== null && target.adminRole === null && target.emailVerificationRequired === true && !target.emailVerifiedAt) {
    return 'That account has not verified its email address yet. Ask them to verify it, then add them.';
  }
  if (target.adminRole === 'SUPER' && next !== 'SUPER' && superAdmins <= 1) return 'KASSA must keep at least one super admin.';
  return null;
}
