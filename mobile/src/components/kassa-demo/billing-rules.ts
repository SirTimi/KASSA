// Rules for subscription billing in the app that can be checked without a phone.

export type BillingEnvironment = 'test' | 'live';

// The only places a subscription payment page may live. The server applies the
// same list; the app checks again before opening anything in a browser.
const checkoutOrigins: Record<BillingEnvironment, string[]> = {
  test: ['https://sandbox.sdk.monnify.com'],
  live: ['https://sdk.monnify.com', 'https://checkout.monnify.com'],
};

/** True when the link is a genuine payment page for the given environment. */
export function trustedCheckout(url: unknown, environment: BillingEnvironment | null | undefined): url is string {
  if (typeof url !== 'string' || url.length > 512 || !environment) return false;
  const match = /^(https:\/\/[A-Za-z0-9.-]+)(\/[^\s]*)?$/.exec(url);
  if (!match || url.includes('@') || url.includes('\\')) return false;
  return checkoutOrigins[environment].includes(match[1].toLowerCase());
}

const PROFIT_NEEDS_PLAN = 'Gross-profit overview requires a higher active KASSA subscription plan.';
/** True when profit is hidden only because of the plan, so the app can offer the upgrade. */
export function profitNeedsPlan(message: string): boolean {
  return message === PROFIT_NEEDS_PLAN;
}

/** What to tell the owner after asking the server about a payment. */
export function verificationMessage(status: string): string {
  if (status === 'SUCCEEDED') return 'Payment confirmed. Your subscription is active.';
  if (status === 'PENDING') return 'Payment not received yet. If you have paid, wait a minute and tap Check payment again.';
  if (status === 'FAILED' || status === 'EXPIRED') return 'That payment did not go through. No money was taken for it. Choose a plan to try again.';
  return 'Payment status: ' + status.toLowerCase().replace(/_/g, ' ') + '. No subscription was activated.';
}
