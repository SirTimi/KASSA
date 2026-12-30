import { PAID_TIER_CODES, PREMIUM_FEATURES, type PremiumFeature, type TierValues } from '../subscription/plan-catalogue';

// Rules for a change to plans and pricing, kept apart from the database so
// they can be tested on their own. Money is in kobo.

export type PlanSettings = {
  tiers: TierValues[];
  quarterlyDiscountPercent: number;
  annualDiscountPercent: number;
};

const MIN_MONTHLY_KOBO = 10_000;        // 100 naira
// An annual payment (12 months) must fit the 32-bit amount column with room to spare.
const MAX_MONTHLY_KOBO = 100_000_000;   // 1,000,000 naira
const naira = (kobo: number) => '₦' + (kobo / 100).toLocaleString('en-NG');
const featureNames: Record<PremiumFeature, string> = {
  customers: 'customers', reports: 'reports', grossProfit: 'gross profit', dataExport: 'data export',
};
const whole = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/**
 * Checks the settings an admin wants to save against the current ones.
 * Returns the cleaned settings, or the first problem in plain words.
 * `ownerIncluded` and the plan codes are not editable and are taken from `current`.
 */
export function checkPlanSettings(input: unknown, current: PlanSettings): { ok: true; settings: PlanSettings } | { ok: false; problem: string } {
  const fail = (problem: string) => ({ ok: false as const, problem });
  if (!input || typeof input !== 'object') return fail('No plan settings were sent.');
  const sent = input as { tiers?: unknown; quarterlyDiscountPercent?: unknown; annualDiscountPercent?: unknown };
  if (!Array.isArray(sent.tiers)) return fail('The list of plans is missing.');
  const tiers: TierValues[] = [];
  for (const existing of current.tiers) {
    const raw = (sent.tiers as unknown[]).find(item => item && typeof item === 'object' && (item as { code?: unknown }).code === existing.code) as Record<string, unknown> | undefined;
    if (!raw) return fail('The ' + existing.name + ' plan is missing from what was sent.');
    const name = typeof raw.name === 'string' ? raw.name.trim().replace(/\s+/g, ' ') : '';
    if (name.length < 2 || name.length > 40) return fail('Each plan needs a name of 2 to 40 characters.');
    const label = name;
    if (existing.code === 'free') {
      if (raw.monthlyKobo !== 0) return fail('The free plan cannot have a price.');
    } else {
      if (!whole(raw.monthlyKobo, MIN_MONTHLY_KOBO, MAX_MONTHLY_KOBO)) {
        return fail(label + ': the monthly price must be between ' + naira(MIN_MONTHLY_KOBO) + ' and ' + naira(MAX_MONTHLY_KOBO) + '.');
      }
      // Whole naira keeps every discounted quarterly and annual price a whole number of kobo.
      if (raw.monthlyKobo % 100 !== 0) return fail(label + ': the monthly price must be a whole number of naira.');
    }
    if (!whole(raw.maxBranches, 1, 500)) return fail(label + ': branches must be a whole number from 1 to 500.');
    if (!whole(raw.maxStaff, 1, 5000)) return fail(label + ': staff must be a whole number from 1 to 5,000.');
    const sentFeatures = raw.features as Record<string, unknown> | null;
    if (!sentFeatures || typeof sentFeatures !== 'object' || PREMIUM_FEATURES.some(key => typeof sentFeatures[key] !== 'boolean')) {
      return fail(label + ': say for each feature whether the plan includes it.');
    }
    tiers.push({
      code: existing.code, name, monthlyKobo: raw.monthlyKobo as number,
      maxBranches: raw.maxBranches, maxStaff: raw.maxStaff, ownerIncluded: existing.ownerIncluded,
      features: Object.fromEntries(PREMIUM_FEATURES.map(key => [key, sentFeatures[key] as boolean])) as Record<PremiumFeature, boolean>,
    });
  }
  if (new Set(tiers.map(tier => tier.name.toLowerCase())).size !== tiers.length) return fail('Two plans cannot share a name.');
  // Upgrades are worked out from the order of the plans, so a higher plan must cost more than the one below it.
  const paid = PAID_TIER_CODES.map(code => tiers.find(tier => tier.code === code)!);
  for (let i = 1; i < paid.length; i++) {
    if (paid[i].monthlyKobo <= paid[i - 1].monthlyKobo) {
      return fail(paid[i].name + ' must cost more than ' + paid[i - 1].name + ', because moving up a plan is treated as an upgrade.');
    }
  }
  if (!whole(sent.quarterlyDiscountPercent, 0, 90)) return fail('The quarterly discount must be a whole number from 0 to 90.');
  if (!whole(sent.annualDiscountPercent, 0, 90)) return fail('The annual discount must be a whole number from 0 to 90.');
  return { ok: true, settings: { tiers, quarterlyDiscountPercent: sent.quarterlyDiscountPercent, annualDiscountPercent: sent.annualDiscountPercent } };
}

/** One line per thing that changed, for the admin log. Empty when nothing changed. */
export function describePlanChange(before: PlanSettings, after: PlanSettings): string[] {
  const changes: string[] = [];
  for (const next of after.tiers) {
    const prev = before.tiers.find(tier => tier.code === next.code);
    if (!prev) continue;
    if (prev.name !== next.name) changes.push(prev.name + ' renamed to ' + next.name);
    if (prev.monthlyKobo !== next.monthlyKobo) changes.push(next.name + ' price ' + naira(prev.monthlyKobo) + ' to ' + naira(next.monthlyKobo) + ' a month');
    if (prev.maxBranches !== next.maxBranches) changes.push(next.name + ' branches ' + prev.maxBranches + ' to ' + next.maxBranches);
    if (prev.maxStaff !== next.maxStaff) changes.push(next.name + ' staff ' + prev.maxStaff + ' to ' + next.maxStaff);
    for (const key of PREMIUM_FEATURES) {
      if (prev.features[key] !== next.features[key]) changes.push(next.name + ' ' + (next.features[key] ? 'now includes ' : 'no longer includes ') + featureNames[key]);
    }
  }
  if (before.quarterlyDiscountPercent !== after.quarterlyDiscountPercent) changes.push('Quarterly discount ' + before.quarterlyDiscountPercent + '% to ' + after.quarterlyDiscountPercent + '%');
  if (before.annualDiscountPercent !== after.annualDiscountPercent) changes.push('Annual discount ' + before.annualDiscountPercent + '% to ' + after.annualDiscountPercent + '%');
  return changes;
}
