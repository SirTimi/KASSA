import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { buildCatalogue, entitlementOf, forgetCatalogue, loadCatalogue, type TierValues } from '../subscription/plan-catalogue';
import { businessEntitlement, entitlementDomain, PAID_PLAN_CODES } from '../subscription/subscription-access';
import { isAdminRole, requireAdmin, roleAtLeast, type Admin, type AdminRole } from './admin-access';
import { ROLE_NAMES, teamChangeProblem } from './admin-team';
import { clearTwoStep } from './two-step.service';
import { checkPlanSettings, describePlanChange, type PlanSettings } from './plan-change';
import { grantDay, grantPeriod, isPaidTier, MAX_GRANT_DAYS } from './plan-grant';

const PAGE_SIZE = 25;

@Injectable()
export class AdminService implements OnModuleInit {
  private readonly logger = new Logger('Admin');
  constructor(private readonly prisma: PrismaService) {}

  /**
   * First administrator. The panel can only be managed by a super admin, so a
   * brand-new installation has nobody who could appoint one. When no super
   * admin exists and KASSA_BOOTSTRAP_ADMIN_EMAIL names an existing account,
   * that account is made the super admin, once. It does nothing afterwards.
   */
  async onModuleInit() {
    const email = (process.env.KASSA_BOOTSTRAP_ADMIN_EMAIL ?? '').trim().toLowerCase();
    if (!email) return;
    try {
      if (await this.prisma.user.count({ where: { adminRole: 'SUPER' } })) return;
      const user = await this.prisma.user.findUnique({ where: { email }, select: { id: true, email: true } });
      if (!user) { this.logger.warn('KASSA_BOOTSTRAP_ADMIN_EMAIL names no existing account; no super admin was appointed.'); return; }
      await this.prisma.$transaction([
        this.prisma.user.update({ where: { id: user.id }, data: { adminRole: 'SUPER', isPlatformAdmin: true } }),
        this.prisma.adminAuditLog.create({ data: {
          adminUserId: null, adminEmail: 'system', action: 'admins.bootstrap', targetType: 'user', targetId: user.id,
          summary: 'First super admin appointed from KASSA_BOOTSTRAP_ADMIN_EMAIL: ' + user.email,
        } }),
      ]);
      this.logger.log('First super admin appointed.');
    } catch (error) {
      this.logger.warn('The first super admin could not be appointed: ' + (error instanceof Error ? error.message : 'unknown error'));
    }
  }

  async me(userId: string) {
    const admin = await requireAdmin(this.prisma, userId);
    return { email: admin.email, fullName: admin.fullName, role: admin.role, canChangePlans: roleAtLeast(admin.role, 'FINANCE'), canManageAdmins: admin.role === 'SUPER' };
  }

  private async planSettings(): Promise<PlanSettings & { version: string }> {
    const [rows, setting] = await Promise.all([
      this.prisma.subscriptionPlanTier.findMany({ orderBy: { sortOrder: 'asc' } }),
      this.prisma.billingSetting.findUnique({ where: { id: 1 } }),
    ]);
    if (!rows.length || !setting) throw new ConflictException('Plans have not been set up in the database yet.');
    const tiers: TierValues[] = rows.map(row => ({
      code: row.code as TierValues['code'], name: row.name, monthlyKobo: row.monthlyKobo,
      maxBranches: row.maxBranches, maxStaff: row.maxStaff, ownerIncluded: row.ownerIncluded,
      features: { customers: row.customers, reports: row.reports, grossProfit: row.grossProfit, dataExport: row.dataExport },
    }));
    // Changes whenever any plan or the discounts change; lets a save detect that someone else saved first.
    const version = String(Math.max(setting.updatedAt.getTime(), ...rows.map(row => row.updatedAt.getTime())));
    return { tiers, quarterlyDiscountPercent: setting.quarterlyDiscountPercent, annualDiscountPercent: setting.annualDiscountPercent, version };
  }

  private planView(settings: PlanSettings & { version: string }, admin: Admin) {
    return {
      ...settings,
      // The twelve prices these settings produce, exactly as businesses are charged.
      plans: buildCatalogue(settings.tiers, settings).plans,
      canChange: roleAtLeast(admin.role, 'FINANCE'),
    };
  }

  async plans(userId: string) {
    const admin = await requireAdmin(this.prisma, userId);
    return this.planView(await this.planSettings(), admin);
  }

  async updatePlans(userId: string, body: { version?: unknown; reason?: unknown } & Record<string, unknown>) {
    const admin = await requireAdmin(this.prisma, userId, 'FINANCE');
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (reason.length < 5 || reason.length > 500) throw new BadRequestException('Give a reason for this change (5 to 500 characters). It is kept in the admin log.');
    const current = await this.planSettings();
    if (body.version !== current.version) {
      throw new ConflictException('Plans were changed by someone else while you were editing. Reload the page and make your change again.');
    }
    const checked = checkPlanSettings(body, current);
    if (!checked.ok) throw new BadRequestException(checked.problem);
    const changes = describePlanChange(current, checked.settings);
    if (!changes.length) throw new BadRequestException('Nothing was changed.');
    const now = new Date();
    await this.prisma.$transaction([
      ...checked.settings.tiers.map(tier => this.prisma.subscriptionPlanTier.update({
        where: { code: tier.code },
        data: { name: tier.name, monthlyKobo: tier.monthlyKobo, maxBranches: tier.maxBranches, maxStaff: tier.maxStaff,
          customers: tier.features.customers, reports: tier.features.reports, grossProfit: tier.features.grossProfit,
          dataExport: tier.features.dataExport, updatedAt: now },
      })),
      this.prisma.billingSetting.update({ where: { id: 1 }, data: {
        quarterlyDiscountPercent: checked.settings.quarterlyDiscountPercent, annualDiscountPercent: checked.settings.annualDiscountPercent, updatedAt: now,
      } }),
      this.prisma.adminAuditLog.create({ data: {
        adminUserId: admin.id, adminEmail: admin.email, action: 'plans.update', targetType: 'plans',
        summary: changes.join('; ').slice(0, 300), reason,
        before: { tiers: current.tiers, quarterlyDiscountPercent: current.quarterlyDiscountPercent, annualDiscountPercent: current.annualDiscountPercent },
        after: { ...checked.settings },
      } }),
    ]);
    forgetCatalogue();
    return { changes, ...this.planView(await this.planSettings(), admin) };
  }

  async auditLog(userId: string, limit: number) {
    await requireAdmin(this.prisma, userId);
    const entries = await this.prisma.adminAuditLog.findMany({
      orderBy: { createdAt: 'desc' }, take: Math.min(Math.max(limit || 50, 1), 200),
      select: { id: true, adminEmail: true, action: true, summary: true, reason: true, createdAt: true },
    });
    return entries.map(entry => ({ ...entry, createdAt: entry.createdAt.toISOString() }));
  }

  /** The plan each of the given businesses is on right now; businesses on the free plan are absent. */
  private async currentPlans(businessIds: string[]) {
    const now = new Date();
    const charges = await this.prisma.subscriptionCharge.findMany({
      where: { businessId: { in: businessIds }, gatewayDomain: entitlementDomain(), status: 'SUCCEEDED', planCode: { in: PAID_PLAN_CODES },
        periodEnd: { gt: now }, OR: [{ periodStart: null }, { periodStart: { lte: now } }] },
      orderBy: { periodEnd: 'desc' }, select: { businessId: true, planName: true, periodEnd: true },
    });
    const plans = new Map<string, { planName: string; expiresAt: string | null }>();
    for (const charge of charges) {
      if (!plans.has(charge.businessId)) plans.set(charge.businessId, { planName: charge.planName, expiresAt: charge.periodEnd?.toISOString() ?? null });
    }
    return plans;
  }

  /** Businesses, newest first, optionally filtered by business name or the owner's email. No sales or customer data. */
  async businesses(userId: string, search: string, page: number) {
    await requireAdmin(this.prisma, userId);
    const term = search.trim().slice(0, 80);
    const pageNumber = Number.isInteger(page) && page > 0 ? Math.min(page, 10_000) : 1;
    const where = term ? { OR: [
      { name: { contains: term, mode: 'insensitive' as const } },
      { memberships: { some: { role: { name: 'Owner' }, user: { email: { contains: term, mode: 'insensitive' as const } } } } },
    ] } : {};
    const [total, rows] = await Promise.all([
      this.prisma.business.count({ where }),
      this.prisma.business.findMany({
        where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (pageNumber - 1) * PAGE_SIZE, take: PAGE_SIZE,
        select: { id: true, name: true, createdAt: true,
          memberships: { where: { role: { name: 'Owner' } }, take: 1, select: { user: { select: { fullName: true, email: true } } } },
          _count: { select: { branches: true, memberships: true } } },
      }),
    ]);
    const plans = await this.currentPlans(rows.map(row => row.id));
    return {
      total, page: pageNumber, pageSize: PAGE_SIZE,
      businesses: rows.map(row => ({
        id: row.id, name: row.name, createdAt: row.createdAt.toISOString(),
        owner: row.memberships[0]?.user ?? null,
        branches: row._count.branches, people: row._count.memberships,
        plan: plans.get(row.id) ?? null,
      })),
    };
  }

  /** One business: who owns it, the plan it is on and its subscription payments. */
  async business(userId: string, businessId: string) {
    const admin = await requireAdmin(this.prisma, userId);
    const row = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { id: true, name: true, type: true, createdAt: true,
        memberships: { where: { role: { name: 'Owner' } }, take: 1, select: { user: { select: { fullName: true, email: true, emailVerifiedAt: true } } } },
        _count: { select: { branches: true, memberships: true } } },
    });
    if (!row) throw new NotFoundException('Business not found.');
    const [entitlement, charges, catalogue] = await Promise.all([
      businessEntitlement(this.prisma, businessId),
      this.prisma.subscriptionCharge.findMany({ where: { businessId, gatewayDomain: entitlementDomain() }, orderBy: { createdAt: 'desc' }, take: 20,
        select: { id: true, planName: true, amountKobo: true, durationDays: true, status: true, gatewayProvider: true, periodStart: true, periodEnd: true, createdAt: true } }),
      loadCatalogue(this.prisma),
    ]);
    const owner = row.memberships[0]?.user;
    // The end of everything already paid for or granted, including periods queued after the current one.
    const now = Date.now();
    const coveredUntil = charges.filter(charge => charge.status === 'SUCCEEDED' && charge.periodEnd && charge.periodEnd.getTime() > now)
      .reduce<Date | null>((latest, charge) => !latest || charge.periodEnd! > latest ? charge.periodEnd : latest, null);
    return {
      coveredUntil: coveredUntil?.toISOString() ?? null,
      id: row.id, name: row.name, type: row.type, createdAt: row.createdAt.toISOString(),
      owner: owner ? { fullName: owner.fullName, email: owner.email, emailVerified: !!owner.emailVerifiedAt } : null,
      branches: row._count.branches, people: row._count.memberships,
      entitlement,
      planName: entitlement.tier === 'free' ? catalogue.free.name : (catalogue.tiers.find(tier => tier.code === entitlement.tier)?.name ?? entitlement.tier),
      payments: charges.map(charge => ({
        id: charge.id, planName: charge.planName, amountKobo: charge.amountKobo, durationDays: charge.durationDays, status: charge.status,
        grantedByAdmin: charge.gatewayProvider === 'ADMIN',
        periodStart: charge.periodStart?.toISOString() ?? null, periodEnd: charge.periodEnd?.toISOString() ?? null, createdAt: charge.createdAt.toISOString(),
      })),
      grantTiers: catalogue.tiers.map(tier => ({ code: tier.code, name: tier.name })),
      canGrant: roleAtLeast(admin.role, 'FINANCE'), maxGrantDays: MAX_GRANT_DAYS,
    };
  }

  /** Finance and super admins: give a business a plan, or more time on the plan it has, without a payment. */
  async grantPlan(userId: string, businessId: string, body: { tier?: unknown; days?: unknown; reason?: unknown }) {
    const admin = await requireAdmin(this.prisma, userId, 'FINANCE');
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (reason.length < 5 || reason.length > 500) throw new BadRequestException('Give a reason for this grant (5 to 500 characters). It is kept in the admin log.');
    if (!isPaidTier(body.tier)) throw new BadRequestException('Choose the plan to grant.');
    const days = body.days;
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > MAX_GRANT_DAYS) {
      throw new BadRequestException('The number of days must be a whole number from 1 to ' + MAX_GRANT_DAYS + '.');
    }
    const tierCode = body.tier;
    const business = await this.prisma.business.findUnique({ where: { id: businessId }, select: { id: true, name: true } });
    if (!business) throw new NotFoundException('Business not found.');
    const tier = (await loadCatalogue(this.prisma)).tiers.find(item => item.code === tierCode)!;
    const domain = entitlementDomain();
    const now = new Date();
    try {
      const result = await this.prisma.$transaction(async tx => {
        const running = await tx.subscriptionCharge.findMany({
          where: { businessId, status: 'SUCCEEDED', gatewayDomain: domain, periodEnd: { gt: now } },
          select: { id: true, planCode: true, amountKobo: true, durationDays: true, periodStart: true, periodEnd: true },
        });
        const period = grantPeriod(tierCode, days, running, now);
        if (!period.ok) throw new ConflictException(period.problem);
        const until = grantDay(period.end);
        const summary = (period.extends ? 'Extended ' + tier.name + ' by ' : 'Granted ' + tier.name + ' for ') + days + (days === 1 ? ' day' : ' days') +
          ' to ' + business.name + ' (until ' + until + ')';
        const charge = await tx.subscriptionCharge.create({ data: {
          businessId, planCode: tierCode + '_monthly', planName: tier.name + ' · Granted by KASSA', durationDays: days, amountKobo: 0,
          reference: 'KSG-' + randomUUID(), status: 'SUCCEEDED', gatewayDomain: domain, gatewayProvider: 'ADMIN',
          confirmedAt: now, periodStart: period.start, periodEnd: period.end, entitlement: entitlementOf(tier),
        } });
        await tx.adminAuditLog.create({ data: {
          adminUserId: admin.id, adminEmail: admin.email, action: 'subscription.grant', targetType: 'business', targetId: businessId,
          summary: summary.slice(0, 300), reason,
          after: { chargeId: charge.id, tier: tierCode, days, periodStart: period.start.toISOString(), periodEnd: period.end.toISOString() },
        } });
        return { summary, periodStart: period.start.toISOString(), periodEnd: period.end.toISOString(), extended: period.extends };
      }, { isolationLevel: 'Serializable' });
      return result;
    } catch (cause) {
      if ((cause as { code?: string })?.code === 'P2034') throw new ConflictException('This business\'s subscription changed at the same time. Check it and try again.');
      throw cause;
    }
  }

  /** Super admins: everyone who has admin access, highest role first. */
  async admins(userId: string) {
    const me = await requireAdmin(this.prisma, userId, 'SUPER');
    const rows = await this.prisma.user.findMany({
      where: { adminRole: { not: null } }, orderBy: { email: 'asc' },
      select: { id: true, email: true, fullName: true, adminRole: true, adminTotpEnrolledAt: true },
    });
    const rank = (role: string | null) => isAdminRole(role) ? ['SUPER', 'FINANCE', 'SUPPORT'].indexOf(role) : 9;
    return rows.filter(row => isAdminRole(row.adminRole)).sort((a, b) => rank(a.adminRole) - rank(b.adminRole))
      .map(row => ({ id: row.id, email: row.email, fullName: row.fullName, role: row.adminRole as AdminRole, isYou: row.id === me.id, twoStep: !!row.adminTotpEnrolledAt }));
  }

  /**
   * Super admins: give an existing account a role, change a role, or (role null) remove admin access.
   * The person is named by email when adding, by id afterwards. Takes effect on their next request,
   * because the role is read from the database every time.
   */
  async setAdminRole(userId: string, target: { email?: string; id?: string }, role: unknown, reasonInput: unknown) {
    const me = await requireAdmin(this.prisma, userId, 'SUPER');
    const reason = typeof reasonInput === 'string' ? reasonInput.trim() : '';
    if (reason.length < 5 || reason.length > 500) throw new BadRequestException('Give a reason for this change (5 to 500 characters). It is kept in the admin log.');
    if (role !== null && !isAdminRole(role)) throw new BadRequestException('Choose a role: Support, Finance or Super admin.');
    const next: AdminRole | null = role;
    const email = (target.email ?? '').trim().toLowerCase();
    try {
      return await this.prisma.$transaction(async tx => {
        const person = await tx.user.findUnique({
          where: target.id ? { id: target.id } : { email },
          select: { id: true, email: true, fullName: true, adminRole: true, emailVerificationRequired: true, emailVerifiedAt: true },
        });
        if (!person) {
          throw new NotFoundException(target.id ? 'Administrator not found.'
            : 'No KASSA account uses that email. The person must create an account first, then you can add them.');
        }
        // Changing or removing is only for people who are administrators; adding goes by email.
        if (target.id && !isAdminRole(person.adminRole)) throw new NotFoundException('Administrator not found.');
        const superAdmins = await tx.user.count({ where: { adminRole: 'SUPER' } });
        const problem = teamChangeProblem(me.id, person, next, superAdmins);
        if (problem) throw new ConflictException(problem);
        const before = isAdminRole(person.adminRole) ? person.adminRole : null;
        await tx.user.update({ where: { id: person.id }, data: { adminRole: next, isPlatformAdmin: next !== null } });
        // Someone who is no longer an administrator keeps no authenticator link or open panel session.
        if (next === null) await clearTwoStep(tx, person.id);
        const summary = next === null ? 'Removed admin access from ' + person.email + ' (was ' + ROLE_NAMES[before!] + ')'
          : before === null ? 'Added ' + person.email + ' as ' + ROLE_NAMES[next]
          : 'Changed ' + person.email + ' from ' + ROLE_NAMES[before] + ' to ' + ROLE_NAMES[next];
        await tx.adminAuditLog.create({ data: {
          adminUserId: me.id, adminEmail: me.email, action: next === null ? 'admins.remove' : before === null ? 'admins.add' : 'admins.role',
          targetType: 'user', targetId: person.id, summary: summary.slice(0, 300), reason, before: { role: before }, after: { role: next },
        } });
        return { summary, id: person.id, email: person.email, fullName: person.fullName, role: next };
      }, { isolationLevel: 'Serializable' });
    } catch (cause) {
      if ((cause as { code?: string })?.code === 'P2034') throw new ConflictException('Administrators were changed at the same time. Reload and try again.');
      throw cause;
    }
  }

  /**
   * Super admins: clear another administrator's two-step sign-in (lost phone and no recovery codes).
   * Their open panel sessions end and they set it up again on their next visit.
   */
  async resetTwoStep(userId: string, targetId: string, reasonInput: unknown) {
    const me = await requireAdmin(this.prisma, userId, 'SUPER');
    const reason = typeof reasonInput === 'string' ? reasonInput.trim() : '';
    if (reason.length < 5 || reason.length > 500) throw new BadRequestException('Give a reason for this reset (5 to 500 characters). It is kept in the admin log.');
    // Resetting your own would let anyone sitting at your open panel remove the second step.
    if (targetId === me.id) throw new ConflictException('You cannot reset your own two-step sign-in. Ask another super admin.');
    const person = await this.prisma.user.findUnique({ where: { id: targetId }, select: { id: true, email: true, adminRole: true, adminTotpEnrolledAt: true } });
    if (!person || !isAdminRole(person.adminRole)) throw new NotFoundException('Administrator not found.');
    if (!person.adminTotpEnrolledAt) throw new ConflictException('That administrator has not set up two-step sign-in yet.');
    const summary = 'Reset two-step sign-in for ' + person.email;
    await this.prisma.$transaction(async tx => {
      await clearTwoStep(tx, person.id);
      await tx.adminAuditLog.create({ data: { adminUserId: me.id, adminEmail: me.email, action: 'two-step.reset', targetType: 'user', targetId: person.id, summary, reason } });
    });
    return { summary };
  }
}
