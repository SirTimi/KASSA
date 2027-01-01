import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { loadCatalogue, PAID_TIER_CODES } from '../subscription/plan-catalogue';
import { entitlementDomain, PAID_PLAN_CODES, tierForPlan } from '../subscription/subscription-access';
import { SubscriptionService } from '../subscription/subscription.service';
import { isAdminRole, requireAdmin, roleAtLeast } from './admin-access';
import { isDeletedAccount } from './admin-team';
import { grantDay } from './plan-grant';

const PAGE_SIZE = 25;
const PAYMENT_STATUSES = ['PENDING', 'SUCCEEDED', 'FAILED', 'SUPERSEDED'] as const;
const LAGOS = 'Africa/Lagos';
const STATUS_WORDS: Record<string, string> = { PENDING: 'awaiting payment', SUCCEEDED: 'paid', FAILED: 'failed', SUPERSEDED: 'replaced' };
const NOT_DELETED = { NOT: { AND: [{ email: { startsWith: 'deleted_' } }, { email: { endsWith: '@accounts.invalid' } }] } };
const pageOf = (page: number) => Number.isInteger(page) && page > 0 ? Math.min(page, 10_000) : 1;
const lagosDate = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: LAGOS, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

/** The day-to-day admin pages: dashboard figures, subscription payments and people's accounts. */
@Injectable()
export class AdminOpsService {
  constructor(private readonly prisma: PrismaService, private readonly subscriptions: SubscriptionService) {}

  /**
   * Dashboard figures about KASSA itself: sign-ups, plans and KASSA's own
   * subscription payments. Nothing here is any business's sales, stock or customers.
   */
  async stats(userId: string) {
    const admin = await requireAdmin(this.prisma, userId);
    const now = new Date();
    const domain = entitlementDomain();
    const days = Array.from({ length: 30 }, (_, i) => lagosDate(new Date(now.getTime() - (29 - i) * 86_400_000)));
    const since = new Date(now.getTime() - 31 * 86_400_000);
    type DayCount = { day: string; count: number };
    const [accounts, businesses, suspended, awaiting, userDays, businessDays, paymentDays, live, catalogue] = await Promise.all([
      this.prisma.user.count({ where: NOT_DELETED }),
      this.prisma.business.count(),
      this.prisma.user.count({ where: { suspendedAt: { not: null } } }),
      this.prisma.subscriptionCharge.count({ where: { gatewayDomain: domain, status: 'PENDING', gatewayProvider: 'MONNIFY' } }),
      this.prisma.$queryRaw<DayCount[]>`SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Africa/Lagos', 'YYYY-MM-DD') AS day, count(*)::int AS count
        FROM "User" WHERE "createdAt" >= ${since} AND NOT (email LIKE 'deleted\\_%' AND email LIKE '%@accounts.invalid') GROUP BY 1`,
      this.prisma.$queryRaw<DayCount[]>`SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Africa/Lagos', 'YYYY-MM-DD') AS day, count(*)::int AS count
        FROM "Business" WHERE "createdAt" >= ${since} GROUP BY 1`,
      this.prisma.$queryRaw<(DayCount & { status: string })[]>`SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Africa/Lagos', 'YYYY-MM-DD') AS day, status::text AS status, count(*)::int AS count
        FROM "SubscriptionCharge" WHERE "createdAt" >= ${since} AND "gatewayDomain" = ${domain} AND "gatewayProvider" <> 'ADMIN' GROUP BY 1, 2`,
      this.prisma.subscriptionCharge.findMany({
        where: { gatewayDomain: domain, status: 'SUCCEEDED', planCode: { in: PAID_PLAN_CODES }, periodEnd: { gt: now }, OR: [{ periodStart: null }, { periodStart: { lte: now } }] },
        orderBy: { periodEnd: 'desc' }, distinct: ['businessId'], select: { planCode: true },
      }),
      loadCatalogue(this.prisma),
    ]);
    const byDay = (rows: DayCount[]) => { const map = new Map(rows.map(row => [row.day, row.count])); return days.map(day => map.get(day) ?? 0); };
    const status = (names: string[]) => days.map(day => paymentDays.filter(row => row.day === day && names.includes(row.status)).reduce((sum, row) => sum + row.count, 0));
    const onTier = new Map<string, number>();
    for (const charge of live) { const tier = tierForPlan(charge.planCode); onTier.set(tier, (onTier.get(tier) ?? 0) + 1); }
    const paying = live.length;
    const known = PAID_TIER_CODES.reduce((sum, code) => sum + (onTier.get(code) ?? 0), 0);
    const plans = [
      { code: 'free', name: catalogue.free.name, businesses: Math.max(0, businesses - paying) },
      ...catalogue.tiers.map(tier => ({ code: tier.code as string, name: tier.name, businesses: onTier.get(tier.code) ?? 0 })),
      // Plans sold before the current four existed.
      ...(paying - known > 0 ? [{ code: 'legacy', name: 'Earlier plans', businesses: paying - known }] : []),
    ];

    // KASSA's own income from plans, by month. Finance and super admins only.
    let income: { month: string; kobo: number }[] | null = null;
    if (roleAtLeast(admin.role, 'FINANCE')) {
      const months = Array.from({ length: 6 }, (_, i) => {
        const [year, month] = lagosDate(now).split('-').map(Number);
        const date = new Date(Date.UTC(year, month - 1 - (5 - i), 1));
        return date.getUTCFullYear() + '-' + String(date.getUTCMonth() + 1).padStart(2, '0');
      });
      const rows = await this.prisma.$queryRaw<{ month: string; kobo: bigint }[]>`SELECT to_char(("confirmedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Africa/Lagos', 'YYYY-MM') AS month, sum("amountKobo")::bigint AS kobo
        FROM "SubscriptionCharge" WHERE status = 'SUCCEEDED' AND "gatewayDomain" = ${domain} AND "gatewayProvider" <> 'ADMIN' AND "confirmedAt" >= ${new Date(now.getTime() - 200 * 86_400_000)} GROUP BY 1`;
      const map = new Map(rows.map(row => [row.month, Number(row.kobo)]));
      income = months.map(month => ({ month, kobo: map.get(month) ?? 0 }));
    }
    return {
      totals: { accounts, businesses, payingBusinesses: paying, paymentsAwaiting: awaiting, suspendedAccounts: suspended },
      days, signups: { accounts: byDay(userDays), businesses: byDay(businessDays) },
      payments: { paid: status(['SUCCEEDED']), awaiting: status(['PENDING']), notCompleted: status(['FAILED', 'SUPERSEDED']) },
      plans, income,
    };
  }

  /** KASSA's subscription payments across all businesses, newest first. */
  async payments(userId: string, query: { status?: string; search?: string; page: number }) {
    const admin = await requireAdmin(this.prisma, userId);
    const domain = entitlementDomain();
    const term = (query.search ?? '').trim().slice(0, 80);
    const status = (PAYMENT_STATUSES as readonly string[]).includes(query.status ?? '') ? query.status as typeof PAYMENT_STATUSES[number] : null;
    const granted = query.status === 'GRANTED';
    const where = {
      gatewayDomain: domain,
      ...(granted ? { gatewayProvider: 'ADMIN' } : status ? { status, gatewayProvider: { not: 'ADMIN' } } : {}),
      ...(term ? { OR: [{ reference: { contains: term, mode: 'insensitive' as const } }, { business: { name: { contains: term, mode: 'insensitive' as const } } }] } : {}),
    };
    const page = pageOf(query.page);
    const [total, rows, awaiting] = await Promise.all([
      this.prisma.subscriptionCharge.count({ where }),
      this.prisma.subscriptionCharge.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
        select: { id: true, reference: true, planName: true, amountKobo: true, status: true, gatewayProvider: true, createdAt: true, confirmedAt: true, periodEnd: true,
          business: { select: { id: true, name: true } } } }),
      this.prisma.subscriptionCharge.count({ where: { gatewayDomain: domain, status: 'PENDING', gatewayProvider: 'MONNIFY' } }),
    ]);
    return {
      total, page, pageSize: PAGE_SIZE, awaiting, canRecheck: roleAtLeast(admin.role, 'FINANCE'),
      payments: rows.map(row => ({
        id: row.id, reference: row.reference, business: row.business, planName: row.planName, amountKobo: row.amountKobo,
        status: row.status as string, grantedByAdmin: row.gatewayProvider === 'ADMIN',
        // An invoice that was replaced can still have been paid, so it can be checked too.
        recheckable: row.gatewayProvider === 'MONNIFY' && (row.status === 'PENDING' || row.status === 'SUPERSEDED'),
        createdAt: row.createdAt.toISOString(), confirmedAt: row.confirmedAt?.toISOString() ?? null, periodEnd: row.periodEnd?.toISOString() ?? null,
      })),
    };
  }

  /**
   * Finance and super admins: ask Monnify again whether a payment that is still
   * waiting was in fact paid, exactly as the business's own "verify" does. If
   * Monnify says paid, the plan starts; otherwise nothing changes.
   */
  async recheckPayment(userId: string, chargeId: string) {
    const admin = await requireAdmin(this.prisma, userId, 'FINANCE');
    const charge = await this.prisma.subscriptionCharge.findUnique({ where: { id: chargeId },
      select: { id: true, reference: true, status: true, gatewayProvider: true, planName: true, business: { select: { id: true, name: true } } } });
    if (!charge) throw new NotFoundException('Payment not found.');
    if (charge.gatewayProvider !== 'MONNIFY') throw new ConflictException('Only Monnify payments can be re-checked.');
    if (charge.status !== 'PENDING' && charge.status !== 'SUPERSEDED') throw new ConflictException('This payment is already settled. There is nothing to re-check.');
    let result: { status: string; expiresAt: string | null };
    try { result = await this.subscriptions.verifyReference(charge.reference); }
    catch (cause) {
      // Monnify unreachable or its answer did not match the invoice: say so, change nothing.
      if (cause instanceof HttpException) throw new HttpException(String((cause.getResponse() as { message?: unknown })?.message ?? cause.message), cause.getStatus());
      // The same Monnify transaction cannot pay two invoices.
      if ((cause as { code?: string })?.code === 'P2002') throw new ConflictException('Monnify reports a transaction that is already recorded against another invoice. Nothing was changed.');
      throw cause;
    }
    // What matters is what is now stored, not the word Monnify used: a replaced invoice Monnify still calls "pending" has not changed.
    const after = await this.prisma.subscriptionCharge.findUnique({ where: { id: charge.id }, select: { status: true, periodEnd: true } });
    const status: string = after?.status ?? charge.status;
    const changed = status !== charge.status;
    const message = status === 'SUCCEEDED' ? 'Monnify confirms this payment. ' + charge.planName + ' is active for ' + charge.business.name + (after?.periodEnd ? ' until ' + grantDay(after.periodEnd) : '') + '.'
      : status === 'FAILED' ? 'Monnify reports this payment failed or expired with nothing paid. It has been marked as failed.'
      : 'Monnify has not received this payment (Monnify says: ' + result.status + '). Nothing was changed.';
    if (changed) {
      await this.prisma.adminAuditLog.create({ data: { adminUserId: admin.id, adminEmail: admin.email, action: 'payments.recheck', targetType: 'payment', targetId: charge.id,
        summary: ('Re-checked a payment for ' + charge.business.name + ' with Monnify: was ' + STATUS_WORDS[charge.status] + ', now ' + (STATUS_WORDS[status] ?? status) + ' (' + charge.reference + ')').slice(0, 300),
        before: { status: charge.status }, after: { status, expiresAt: after?.periodEnd?.toISOString() ?? null } } });
    }
    return { status, changed, message };
  }

  /** People's accounts, newest first; search by name or email. Shows which businesses they belong to, nothing about what those businesses sell. */
  async users(userId: string, query: { search?: string; suspended?: boolean; page: number }) {
    const admin = await requireAdmin(this.prisma, userId);
    const term = (query.search ?? '').trim().slice(0, 80);
    const where = {
      ...NOT_DELETED,
      ...(query.suspended ? { suspendedAt: { not: null } } : {}),
      ...(term ? { OR: [{ email: { contains: term, mode: 'insensitive' as const } }, { fullName: { contains: term, mode: 'insensitive' as const } }] } : {}),
    };
    const page = pageOf(query.page);
    const [total, rows] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
        select: { id: true, email: true, fullName: true, createdAt: true, emailVerificationRequired: true, emailVerifiedAt: true, adminRole: true, suspendedAt: true, suspendedReason: true,
          memberships: { take: 5, select: { business: { select: { id: true, name: true } }, role: { select: { name: true } } } } } }),
    ]);
    return {
      total, page, pageSize: PAGE_SIZE, canSuspend: admin.role === 'SUPER',
      users: rows.map(row => ({
        id: row.id, email: row.email, fullName: row.fullName, createdAt: row.createdAt.toISOString(),
        emailVerified: !!row.emailVerifiedAt || !row.emailVerificationRequired, isAdmin: isAdminRole(row.adminRole), isYou: row.id === admin.id,
        suspendedAt: row.suspendedAt?.toISOString() ?? null, suspendedReason: row.suspendedReason,
        businesses: row.memberships.map(item => ({ id: item.business.id, name: item.business.name, role: item.role.name })),
      })),
    };
  }

  /**
   * Super admins: suspend a person's account (signed out everywhere at once,
   * cannot sign in) or lift the suspension. Their businesses and data are
   * untouched and other staff carry on.
   */
  async setSuspended(userId: string, targetId: string, suspend: boolean, reasonInput: unknown) {
    const admin = await requireAdmin(this.prisma, userId, 'SUPER');
    const reason = typeof reasonInput === 'string' ? reasonInput.trim() : '';
    if (reason.length < 5 || reason.length > 500) throw new BadRequestException('Give a reason (5 to 500 characters). It is kept in the admin log.');
    if (targetId === admin.id) throw new ConflictException('You cannot suspend your own account.');
    const person = await this.prisma.user.findUnique({ where: { id: targetId }, select: { id: true, email: true, adminRole: true, suspendedAt: true } });
    if (!person || isDeletedAccount(person.email)) throw new NotFoundException('Account not found.');
    if (suspend && isAdminRole(person.adminRole)) throw new ConflictException('This person is an administrator. Remove their admin access first, then suspend the account.');
    if (suspend === !!person.suspendedAt) throw new ConflictException(suspend ? 'This account is already suspended.' : 'This account is not suspended.');
    const summary = (suspend ? 'Suspended ' : 'Lifted the suspension of ') + person.email;
    await this.prisma.$transaction(async tx => {
      if (suspend) {
        // Raising authVersion ends every access token; removing the sessions ends every "stay signed in".
        await tx.user.update({ where: { id: person.id }, data: { suspendedAt: new Date(), suspendedReason: reason, authVersion: { increment: 1 } } });
        await tx.authSession.deleteMany({ where: { userId: person.id } });
        await tx.pushDevice.deleteMany({ where: { userId: person.id } });
      } else {
        await tx.user.update({ where: { id: person.id }, data: { suspendedAt: null, suspendedReason: null } });
      }
      await tx.adminAuditLog.create({ data: { adminUserId: admin.id, adminEmail: admin.email, action: suspend ? 'users.suspend' : 'users.unsuspend',
        targetType: 'user', targetId: person.id, summary, reason } });
    });
    return { summary };
  }
}
