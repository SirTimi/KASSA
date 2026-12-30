import { BadRequestException, ConflictException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { buildCatalogue, forgetCatalogue, type TierValues } from '../subscription/plan-catalogue';
import { requireAdmin, roleAtLeast, type Admin } from './admin-access';
import { checkPlanSettings, describePlanChange, type PlanSettings } from './plan-change';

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
    return { email: admin.email, fullName: admin.fullName, role: admin.role, canChangePlans: roleAtLeast(admin.role, 'FINANCE') };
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
}
