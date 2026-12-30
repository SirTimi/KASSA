import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

import {
  BILLING_CYCLE_CODES, PAID_TIER_CODES, entitlementOf, loadCatalogue, readEntitlement,
  type BillingCycle, type PaidTier, type PlanEntitlement, type PremiumFeature,
} from './plan-catalogue';

export type { BillingCycle, PaidTier, PremiumFeature };
export type SubscriptionTier = 'free' | 'monthly' | 'quarterly' | 'annual' | PaidTier;
export type SubscriptionEntitlement = PlanEntitlement & { tier: SubscriptionTier };

// Plans sold before the four tiers existed. Their payments carry no stored
// entitlement, so what they bought is fixed here until they run out.
const fullFeatures = { customers: true, reports: true, grossProfit: true, dataExport: true };
const LEGACY_ENTITLEMENTS: Record<'monthly' | 'quarterly' | 'annual', PlanEntitlement> = {
  monthly: { maxBranches: 1, maxStaff: 3, ownerIncluded: true,
    features: { customers: true, reports: false, grossProfit: false, dataExport: false } },
  quarterly: { maxBranches: 3, maxStaff: 15, ownerIncluded: true,
    features: { customers: true, reports: true, grossProfit: false, dataExport: false } },
  annual: { maxBranches: 10, maxStaff: 50, ownerIncluded: true, features: { ...fullFeatures } },
};
const LEGACY_PLAN_CODES = ['monthly', 'quarterly', 'annual'] as const;
/** Every plan code a paid subscription can carry. The codes are fixed; prices and limits are not. */
export const PAID_PLAN_CODES: string[] = [
  ...LEGACY_PLAN_CODES,
  ...PAID_TIER_CODES.flatMap(tier => BILLING_CYCLE_CODES.map(cycle => tier + '_' + cycle)),
];
export function tierForPlan(code: string): SubscriptionTier {
  const tier = PAID_TIER_CODES.find(item => code.startsWith(item + '_') && (BILLING_CYCLE_CODES as readonly string[]).includes(code.slice(item.length + 1)));
  if (tier) return tier;
  return LEGACY_PLAN_CODES.find(p => p === code) ?? 'free';
}

/** Higher number = higher tier. Legacy and unknown plans rank lowest. */
export function tierRank(planCode: string): number {
  const tier = tierForPlan(planCode);
  return (PAID_TIER_CODES as readonly string[]).indexOf(tier) + 1;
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

type EntitlementStore = Pick<PrismaService, 'subscriptionCharge'> & Partial<Pick<PrismaService, 'subscriptionPlanTier' | 'billingSetting'>>;
type CapacityStore = EntitlementStore & Pick<PrismaService, 'branch' | 'businessMembership' | 'staffInvitation'>;

export async function businessEntitlement(prisma: EntitlementStore, businessId: string) {
  const now = new Date();
  const active = await prisma.subscriptionCharge.findFirst({
    where: {
      businessId, gatewayDomain: entitlementDomain(), status: 'SUCCEEDED', periodEnd: { gt: now },
      planCode: { in: PAID_PLAN_CODES },
      OR: [{ periodStart: null }, { periodStart: { lte: now } }],
    },
    orderBy: { periodEnd: 'desc' },
    select: { planCode: true, periodEnd: true, entitlement: true },
  });
  const tier = tierForPlan(active?.planCode ?? 'free');
  return { ...(await entitlementFor(prisma, tier, active?.entitlement)), tier, expiresAt: active?.periodEnd?.toISOString() ?? null };
}

/**
 * What a business may do on a plan.
 *
 * A payment keeps the limits and features it bought (stored on it at
 * purchase), so a later change to a plan never takes anything away from a
 * business in the middle of a period it has paid for. Old plans and payments
 * without a stored value use their fixed or current values. The free plan is
 * never bought, so it always follows the current values.
 */
export async function entitlementFor(prisma: EntitlementStore, tier: SubscriptionTier, stored?: unknown): Promise<PlanEntitlement> {
  const bought = readEntitlement(stored);
  if (bought) return bought;
  if (tier === 'monthly' || tier === 'quarterly' || tier === 'annual') return LEGACY_ENTITLEMENTS[tier];
  const catalogue = await loadCatalogue(prisma);
  if (tier === 'free') return entitlementOf(catalogue.free);
  return entitlementOf(catalogue.tiers.find(item => item.code === tier)!);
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
