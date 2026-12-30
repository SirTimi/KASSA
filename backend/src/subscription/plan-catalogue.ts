import type { PrismaService } from '../prisma/prisma.service';

// The plans KASSA sells. Values live in the database (SubscriptionPlanTier and
// BillingSetting) so admins can change them; the codes and the order of the
// tiers are fixed here. Money is in kobo.

export type PremiumFeature = 'customers' | 'reports' | 'grossProfit' | 'dataExport';
export const PREMIUM_FEATURES: PremiumFeature[] = ['customers', 'reports', 'grossProfit', 'dataExport'];
export const PAID_TIER_CODES = ['starter', 'growth', 'business', 'enterprise'] as const;
export type PaidTier = typeof PAID_TIER_CODES[number];
export const BILLING_CYCLE_CODES = ['monthly', 'quarterly', 'annual'] as const;
export type BillingCycle = typeof BILLING_CYCLE_CODES[number];

export type TierValues = {
  code: 'free' | PaidTier; name: string; monthlyKobo: number;
  maxBranches: number; maxStaff: number; ownerIncluded: boolean;
  features: Record<PremiumFeature, boolean>;
};
/** What a plan allows. Stored on every payment at the moment of purchase. */
export type PlanEntitlement = Pick<TierValues, 'maxBranches' | 'maxStaff' | 'ownerIncluded' | 'features'>;
export type CatalogueCycle = { code: BillingCycle; label: string; months: number; durationDays: number; discountPercent: number };
export type CataloguePlan = {
  code: string; name: string; tier: PaidTier; tierName: string; billingCycle: BillingCycle;
  amountKobo: number; durationDays: number; discountPercent: number; savingsKobo: number; monthlyEquivalentKobo: number;
};
export type Catalogue = { free: TierValues; tiers: (TierValues & { code: PaidTier })[]; cycles: CatalogueCycle[]; plans: CataloguePlan[] };

const allFeatures = { customers: true, reports: true, grossProfit: true, dataExport: true };
/** The values KASSA launched with. Used to seed the tables and by tests that run without a database. */
export const DEFAULT_TIERS: TierValues[] = [
  { code: 'free', name: 'Free', monthlyKobo: 0, maxBranches: 1, maxStaff: 1, ownerIncluded: true,
    features: { customers: false, reports: false, grossProfit: false, dataExport: false } },
  { code: 'starter', name: 'Starter', monthlyKobo: 200_000, maxBranches: 1, maxStaff: 3, ownerIncluded: false, features: { ...allFeatures } },
  { code: 'growth', name: 'Growth', monthlyKobo: 500_000, maxBranches: 2, maxStaff: 10, ownerIncluded: false, features: { ...allFeatures } },
  { code: 'business', name: 'Business', monthlyKobo: 1_000_000, maxBranches: 5, maxStaff: 25, ownerIncluded: false, features: { ...allFeatures } },
  { code: 'enterprise', name: 'Enterprise', monthlyKobo: 1_800_000, maxBranches: 10, maxStaff: 50, ownerIncluded: false, features: { ...allFeatures } },
];
export const DEFAULT_DISCOUNTS = { quarterlyDiscountPercent: 10, annualDiscountPercent: 20 };

export function buildCatalogue(tiers: TierValues[], discounts: { quarterlyDiscountPercent: number; annualDiscountPercent: number }): Catalogue {
  const byCode = new Map(tiers.map(tier => [tier.code, tier]));
  const free = byCode.get('free') ?? DEFAULT_TIERS[0];
  const paid = PAID_TIER_CODES.map(code => (byCode.get(code) ?? DEFAULT_TIERS.find(tier => tier.code === code)!) as TierValues & { code: PaidTier });
  const cycles: CatalogueCycle[] = [
    { code: 'monthly', label: 'Monthly', months: 1, durationDays: 30, discountPercent: 0 },
    { code: 'quarterly', label: 'Quarterly', months: 3, durationDays: 90, discountPercent: discounts.quarterlyDiscountPercent },
    { code: 'annual', label: 'Annually', months: 12, durationDays: 365, discountPercent: discounts.annualDiscountPercent },
  ];
  const plans = paid.flatMap(tier => cycles.map(cycle => ({
    code: tier.code + '_' + cycle.code,
    name: tier.name + ' · ' + cycle.label,
    tier: tier.code, tierName: tier.name, billingCycle: cycle.code,
    amountKobo: tier.monthlyKobo * cycle.months * (100 - cycle.discountPercent) / 100,
    durationDays: cycle.durationDays, discountPercent: cycle.discountPercent,
    savingsKobo: tier.monthlyKobo * cycle.months * cycle.discountPercent / 100,
    monthlyEquivalentKobo: tier.monthlyKobo * (100 - cycle.discountPercent) / 100,
  })));
  return { free, tiers: paid, cycles, plans };
}

export function entitlementOf(tier: TierValues): PlanEntitlement {
  return { maxBranches: tier.maxBranches, maxStaff: tier.maxStaff, ownerIncluded: tier.ownerIncluded, features: { ...tier.features } };
}

/** Reads a stored entitlement back, or null when the stored value is not one. */
export function readEntitlement(value: unknown): PlanEntitlement | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  const features = item.features as Record<string, unknown> | null;
  const whole = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0;
  if (!whole(item.maxBranches) || !whole(item.maxStaff) || typeof item.ownerIncluded !== 'boolean' ||
      !features || typeof features !== 'object' || PREMIUM_FEATURES.some(key => typeof features[key] !== 'boolean')) return null;
  return {
    maxBranches: item.maxBranches as number, maxStaff: item.maxStaff as number, ownerIncluded: item.ownerIncluded,
    features: Object.fromEntries(PREMIUM_FEATURES.map(key => [key, features[key] as boolean])) as Record<PremiumFeature, boolean>,
  };
}

type TierRow = Omit<TierValues, 'features' | 'code'> & { code: string } & Record<PremiumFeature, boolean>;
type CatalogueStore = {
  subscriptionPlanTier?: { findMany(args: { orderBy: { sortOrder: 'asc' } }): Promise<TierRow[]> };
  billingSetting?: { findUnique(args: { where: { id: number } }): Promise<{ quarterlyDiscountPercent: number; annualDiscountPercent: number } | null> };
};

// Plans are read on almost every billing and limit check. The values change a
// few times a year, so each server instance keeps them for a short while. An
// admin's change clears this instance at once and reaches the others within
// the same half minute.
const KEEP_MS = 30_000;
let kept: { at: number; catalogue: Catalogue } | null = null;
export function forgetCatalogue(): void { kept = null; }

export async function loadCatalogue(prisma: Pick<PrismaService, never> | CatalogueStore): Promise<Catalogue> {
  const store = prisma as CatalogueStore;
  // Test doubles without these tables get the launch values. A real database
  // error is never swallowed: charging a stale price would be worse than failing.
  if (!store.subscriptionPlanTier || !store.billingSetting) return buildCatalogue(DEFAULT_TIERS, DEFAULT_DISCOUNTS);
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.catalogue;
  const [rows, setting] = await Promise.all([
    store.subscriptionPlanTier.findMany({ orderBy: { sortOrder: 'asc' } }),
    store.billingSetting.findUnique({ where: { id: 1 } }),
  ]);
  const tiers = rows.filter(row => row.code === 'free' || (PAID_TIER_CODES as readonly string[]).includes(row.code)).map(row => ({
    code: row.code as TierValues['code'], name: row.name, monthlyKobo: row.monthlyKobo,
    maxBranches: row.maxBranches, maxStaff: row.maxStaff, ownerIncluded: row.ownerIncluded,
    features: { customers: row.customers, reports: row.reports, grossProfit: row.grossProfit, dataExport: row.dataExport },
  }));
  const catalogue = buildCatalogue(tiers.length ? tiers : DEFAULT_TIERS, setting ?? DEFAULT_DISCOUNTS);
  kept = { at: Date.now(), catalogue };
  return catalogue;
}
