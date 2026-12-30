import { PAID_TIER_CODES, type PaidTier } from '../subscription/plan-catalogue';
import { tierForPlan, type RunningCharge } from '../subscription/subscription-access';

// A plan given by hand from the admin panel (goodwill, a payment that could
// not be completed online, a trial for a partner). Kept apart from the
// database so the rules can be tested on their own.

export const MAX_GRANT_DAYS = 366;
// Dates in messages and the admin log are KASSA business days (Africa/Lagos), as in reports.
const lagosDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', year: 'numeric' });
export const grantDay = (date: Date) => lagosDay.format(date);
export const isPaidTier = (value: unknown): value is PaidTier => (PAID_TIER_CODES as readonly unknown[]).includes(value);

/**
 * When a granted plan starts and ends.
 *
 * A grant never shortens or replaces time a business already has:
 *  - nothing running: the plan starts now;
 *  - the same plan running: the grant is added after it ends (an extension);
 *  - a different plan running: refused, because starting another plan would
 *    cut short the one in progress. The business can be extended on the plan
 *    it has, or granted another plan once the current one ends.
 */
export function grantPeriod(tier: PaidTier, days: number, running: RunningCharge[], now: Date):
  { ok: true; start: Date; end: Date; extends: boolean } | { ok: false; problem: string } {
  const live = running.filter(item => item.periodEnd !== null && item.periodEnd.getTime() > now.getTime());
  const other = live.find(item => tierForPlan(item.planCode) !== tier);
  if (other) {
    const until = live.reduce((latest, item) => item.periodEnd! > latest ? item.periodEnd! : latest, now);
    return { ok: false, problem: 'This business has a different plan running until ' + grantDay(until) +
      '. A grant cannot cut that short. Extend the plan it is on, or grant another plan after it ends.' };
  }
  const start = live.reduce((latest, item) => item.periodEnd! > latest ? item.periodEnd! : latest, now);
  return { ok: true, start, end: new Date(start.getTime() + days * 86_400_000), extends: live.length > 0 };
}
