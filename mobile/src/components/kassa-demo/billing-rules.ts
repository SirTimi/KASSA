// Plan rules in the app that can be checked without a phone. Plans are bought on the website, never in the app.

const PROFIT_NEEDS_PLAN = 'Gross-profit overview requires a higher active KASSA subscription plan.';
/** True when profit is hidden only because of the plan, so the app can say so plainly. */
export function profitNeedsPlan(message: string): boolean {
  return message === PROFIT_NEEDS_PLAN;
}
