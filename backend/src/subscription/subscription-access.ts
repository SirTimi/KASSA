import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

export const BILLING_CYCLES = [
  { code: 'monthly', label: 'Monthly', months: 1, durationDays: 30, discountPercent: 0 },
  { code: 'quarterly', label: 'Quarterly', months: 3, durationDays: 90, discountPercent: 10 },
  { code: 'annual', label: 'Annually', months: 12, durationDays: 365, discountPercent: 20 },
] as const;
export const PAID_TIERS = [
  { code: 'starter', name: 'Starter', monthlyKobo: 200_000, maxBranches: 1, maxStaff: 3 },
  { code: 'growth', name: 'Growth', monthlyKobo: 500_000, maxBranches: 2, maxStaff: 10 },
  { code: 'business', name: 'Business', monthlyKobo: 1_000_000, maxBranches: 5, maxStaff: 25 },
  { code: 'enterprise', name: 'Enterprise', monthlyKobo: 1_800_000, maxBranches: 10, maxStaff: 50 },
] as const;
export type PaidTier = typeof PAID_TIERS[number]['code'];
export type BillingCycle = typeof BILLING_CYCLES[number]['code'];
export type SubscriptionTier = 'free' | 'monthly' | 'quarterly' | 'annual' | PaidTier;
export type PremiumFeature = 'customers' | 'reports' | 'grossProfit' | 'dataExport';
export type SubscriptionEntitlement = {
  tier: SubscriptionTier;
  maxBranches: number;
  maxStaff: number;
  ownerIncluded: boolean;
  features: Record<PremiumFeature, boolean>;
};
const fullFeatures = { customers: true, reports: true, grossProfit: true, dataExport: true };
function paidEntitlement(tier: typeof PAID_TIERS[number]): SubscriptionEntitlement {
  return { tier: tier.code, maxBranches: tier.maxBranches, maxStaff: tier.maxStaff,
    ownerIncluded: false, features: { ...fullFeatures } };
}
// Legacy paid charges retain their purchased entitlements until expiration.
export const SUBSCRIPTION_ENTITLEMENTS: Record<SubscriptionTier, SubscriptionEntitlement> = {
  free: { tier: 'free', maxBranches: 1, maxStaff: 1, ownerIncluded: true,
    features: { customers: false, reports: false, grossProfit: false, dataExport: false } },
  monthly: { tier: 'monthly', maxBranches: 1, maxStaff: 3, ownerIncluded: true,
    features: { customers: true, reports: false, grossProfit: false, dataExport: false } },
  quarterly: { tier: 'quarterly', maxBranches: 3, maxStaff: 15, ownerIncluded: true,
    features: { customers: true, reports: true, grossProfit: false, dataExport: false } },
  annual: { tier: 'annual', maxBranches: 10, maxStaff: 50, ownerIncluded: true,
    features: { ...fullFeatures } },
  starter: paidEntitlement(PAID_TIERS[0]),
  growth: paidEntitlement(PAID_TIERS[1]),
  business: paidEntitlement(PAID_TIERS[2]),
  enterprise: paidEntitlement(PAID_TIERS[3]),
};
export const SUBSCRIPTION_PLANS = PAID_TIERS.flatMap(tier => BILLING_CYCLES.map(cycle => ({
  code: tier.code + '_' + cycle.code,
  name: tier.name + ' · ' + cycle.label,
  tier: tier.code,
  tierName: tier.name,
  billingCycle: cycle.code,
  amountKobo: tier.monthlyKobo * cycle.months * (100 - cycle.discountPercent) / 100,
  durationDays: cycle.durationDays,
  discountPercent: cycle.discountPercent,
  savingsKobo: tier.monthlyKobo * cycle.months * cycle.discountPercent / 100,
  monthlyEquivalentKobo: tier.monthlyKobo * (100 - cycle.discountPercent) / 100,
})));
const LEGACY_PLAN_CODES = ['monthly', 'quarterly', 'annual'] as const;
export const PAID_PLAN_CODES = [...LEGACY_PLAN_CODES, ...SUBSCRIPTION_PLANS.map(p => p.code)];
export function tierForPlan(code: string): SubscriptionTier {
  const plan = SUBSCRIPTION_PLANS.find(p => p.code === code);
  if (plan) return plan.tier;
  return LEGACY_PLAN_CODES.find(p => p === code) ?? 'free';
}

/** Higher number = higher tier. Legacy and unknown plans rank lowest. */
export function tierRank(planCode: string): number {
  const plan = SUBSCRIPTION_PLANS.find(p => p.code === planCode);
  return plan ? PAID_TIERS.findIndex(tier => tier.code === plan.tier) + 1 : 0;
}

export type RunningCharge = {
  id: string; planCode: string; amountKobo: number; durationDays: number;
  periodStart: Date | null; periodEnd: Date | null;
};

/**
 * Decide when a newly paid charge runs, given the business's paid periods
 * that have not ended yet.
 *
 * - Renewal or downgrade (a same or higher tier is still paid for): the new
 *   period queues after everything already paid for.
 * - Upgrade (only lower tiers remain): the new plan starts at once. The
 *   unused part of the lower plans is worth money, so it is converted into
 *   extra days at the new plan's daily price, and those plans end now so the
 *   same time is not counted twice.
 */
export function subscriptionPeriod(
  charge: { planCode: string; amountKobo: number; durationDays: number },
  running: RunningCharge[], paidAt: Date,
): { start: Date; end: Date; replaced: RunningCharge[] } {
  const DAY = 86_400_000;
  const durationMs = charge.durationDays * DAY;
  const live = running.filter(item => item.periodEnd !== null && item.periodEnd.getTime() > paidAt.getTime());
  const rank = tierRank(charge.planCode);
  if (!live.length || live.some(item => tierRank(item.planCode) >= rank)) {
    const start = live.reduce((latest, item) => item.periodEnd! > latest ? item.periodEnd! : latest, paidAt);
    return { start, end: new Date(start.getTime() + durationMs), replaced: [] };
  }
  let creditKobo = 0n;
  for (const item of live) {
    const end = item.periodEnd!.getTime();
    const begin = item.periodStart ? item.periodStart.getTime() : end - item.durationDays * DAY;
    const total = end - begin;
    const unused = end - Math.max(begin, paidAt.getTime());
    if (total > 0 && unused > 0) creditKobo += BigInt(item.amountKobo) * BigInt(unused) / BigInt(total);
  }
  const extraMs = charge.amountKobo > 0
    ? Number(creditKobo * BigInt(durationMs) / BigInt(charge.amountKobo)) : 0;
  return { start: paidAt, end: new Date(paidAt.getTime() + durationMs + extraMs), replaced: live };
}

export function featureGatesEnabled(): boolean {
  // Safe rollout: don't lock out existing production businesses on deployment.
  // Enable only after migration, subscriptions and account access are tested.
  return process.env.KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED === 'true';
}

export function entitlementDomain(): 'test' | 'live' {
  // Production never grants real entitlements for sandbox or old test charges.
  return process.env.NODE_ENV === 'production' || process.env.MONNIFY_ENVIRONMENT === 'live' ? 'live' : 'test';
}

type EntitlementStore = Pick<PrismaService, 'subscriptionCharge'>;
type CapacityStore = Pick<PrismaService, 'subscriptionCharge' | 'branch' | 'businessMembership' | 'staffInvitation'>;

export async function businessEntitlement(prisma: EntitlementStore, businessId: string) {
  const now = new Date();
  const active = await prisma.subscriptionCharge.findFirst({
    where: {
      businessId, gatewayDomain: entitlementDomain(), status: 'SUCCEEDED', periodEnd: { gt: now },
      planCode: { in: PAID_PLAN_CODES },
      OR: [{ periodStart: null }, { periodStart: { lte: now } }],
    },
    orderBy: { periodEnd: 'desc' },
    select: { planCode: true, periodEnd: true },
  });
  const tier = tierForPlan(active?.planCode ?? 'free');
  return { ...SUBSCRIPTION_ENTITLEMENTS[tier], expiresAt: active?.periodEnd?.toISOString() ?? null };
}

const labels: Record<PremiumFeature, string> = {
  customers: 'Customer management',
  reports: 'Reports & Analytics',
  grossProfit: 'Gross-profit overview',
  dataExport: 'Data Export',
};

export async function requireSubscriptionFeature(
  prisma: PrismaService, businessId: string, feature: PremiumFeature,
): Promise<void> {
  if (!featureGatesEnabled()) return;
  const entitlement = await businessEntitlement(prisma, businessId);
  if (!entitlement.features[feature]) {
    throw new ForbiddenException(labels[feature] + ' requires a higher active KASSA subscription plan.');
  }
}

export async function requireSubscriptionCapacity(
  prisma: CapacityStore, businessId: string, resource: 'branches' | 'staff',
): Promise<void> {
  if (!featureGatesEnabled()) return;
  const entitlement = await businessEntitlement(prisma, businessId);
  const max = resource === 'branches' ? entitlement.maxBranches : entitlement.maxStaff;
  // Staff invitations reserve capacity until revoked, expired or accepted.
  const count = resource === 'branches' ? await prisma.branch.count({
    where: { businessId },
  }) : (await prisma.businessMembership.count({ where: { businessId,
      ...(entitlement.ownerIncluded ? {} : { role: { name: { not: 'Owner' } } }),
    } })) +
    (await prisma.staffInvitation.count({
      where: { businessId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    }));
  if (count >= max) {
    throw new ForbiddenException(
      'Your ' + entitlement.tier + ' subscription permits at most ' +
      max + (resource === 'branches' ? ' branch(es).' :
        entitlement.ownerIncluded ? ' staff account(s), including the owner.' : ' staff account(s), excluding the owner.') +
      ' Upgrade your subscription to add more.',
    );
  }
}

/** Run count + mutation under PostgreSQL serializable isolation. Two concurrent
 * invitations or branch additions cannot both consume the last slot. */
export async function capacityTransaction<T>(prisma: PrismaService, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.$transaction(work, { isolationLevel: 'Serializable' });
    } catch (cause) {
      if ((cause as { code?: string })?.code !== 'P2034') throw cause;
      if (attempt === 2) throw new ConflictException('Business capacity changed concurrently. Retry the request.');
    }
  }
  throw new ConflictException('Business capacity changed concurrently. Retry the request.');
}
