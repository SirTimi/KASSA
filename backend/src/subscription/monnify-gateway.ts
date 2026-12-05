import { BadGatewayException, ServiceUnavailableException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';

export type GatewayDomain = 'test' | 'live';
export type MonnifyConfig = { domain: GatewayDomain; origin: string; apiKey: string; secretKey: string; contractCode: string };
export function monnifyConfig(): MonnifyConfig {
  const environment = process.env.MONNIFY_ENVIRONMENT?.trim() || 'sandbox';
  const apiKey = process.env.MONNIFY_API_KEY?.trim() ?? '';
  const secretKey = process.env.MONNIFY_SECRET_KEY?.trim() ?? '';
  const contractCode = process.env.MONNIFY_CONTRACT_CODE?.trim() ?? '';
  const live = environment === 'live';
  if (!['sandbox', 'live'].includes(environment) || !apiKey.startsWith(live ? 'MK_PROD_' : 'MK_TEST_') || !secretKey || !contractCode ||
      (live && process.env.KASSA_BILLING_LIVE_ENABLED !== 'true')) {
    throw new ServiceUnavailableException('KASSA subscription payments are not configured for the selected Monnify environment.');
  }
  return { domain: live ? 'live' : 'test', origin: live ? 'https://api.monnify.com' : 'https://sandbox.monnify.com', apiKey, secretKey, contractCode };
}

export function trustedMonnifyCheckout(value: unknown, domain: GatewayDomain): value is string {
  if (typeof value !== 'string' || value.length > 512) return false;
  try {
    const url = new URL(value);
    const allowed = domain === 'test' ? ['https://sandbox.sdk.monnify.com'] : ['https://sdk.monnify.com', 'https://checkout.monnify.com'];
    return allowed.includes(url.origin) && !url.username && !url.password;
  } catch { return false; }
}

type Reply<T> = { requestSuccessful?: boolean; responseBody?: T };
async function call<T>(config: MonnifyConfig, route: string, method: 'GET' | 'POST', authorization: string, body?: object): Promise<T> {
  try {
    const response = await fetch(config.origin + route, {
      method, headers: { Authorization: authorization, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}), cache: 'no-store',
      redirect: 'error', signal: AbortSignal.timeout(6000),
    });
    const payload = await response.json() as Reply<T>;
    if (!response.ok || payload.requestSuccessful !== true || !payload.responseBody) throw Error('Monnify rejected request');
    return payload.responseBody;
  } catch {
    // A timeout or ambiguous provider response must never create a second invoice.
    throw new BadGatewayException('Monnify could not complete the request. Check billing status before retrying.');
  }
}

export async function monnifyToken(config: MonnifyConfig) {
  const reply = await call<{ accessToken?: string }>(config, '/api/v1/auth/login', 'POST',
    'Basic ' + Buffer.from(config.apiKey + ':' + config.secretKey).toString('base64'));
  if (typeof reply.accessToken !== 'string' || !reply.accessToken) throw new BadGatewayException('Monnify authentication response was incomplete');
  return reply.accessToken;
}

export type MonnifyInitialization = { paymentReference?: string; transactionReference?: string; checkoutUrl?: string };
export function initializeMonnify(config: MonnifyConfig, token: string, input: object) {
  return call<MonnifyInitialization>(config, '/api/v1/merchant/transactions/init-transaction', 'POST', 'Bearer ' + token, input);
}

export type MonnifyTransaction = { paymentReference?: string; transactionReference?: string; paymentStatus?: string; currencyCode?: string; currency?: string; amountPaid?: string | number; totalPayable?: string | number; paidOn?: string };
export async function queryMonnify(config: MonnifyConfig, reference: string) {
  const token = await monnifyToken(config);
  return call<MonnifyTransaction>(config, '/api/v2/merchant/transactions/query?paymentReference=' + encodeURIComponent(reference), 'GET', 'Bearer ' + token);
}

export function monnifyAmountKobo(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const raw = String(value);
  if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(amount) ? amount : null;
}
export function validMonnifyReference(value: unknown): value is string {
  return typeof value === 'string' && /^MNFY\|[A-Za-z0-9|_-]{1,60}$/.test(value);
}

export function verifyMonnifySignature(raw: Buffer, signature: unknown, secret: string): boolean {
  if (typeof signature !== 'string' || !/^[a-f0-9]{128}$/i.test(signature) || !secret) return false;
  return timingSafeEqual(createHmac('sha512', secret).update(raw).digest(), Buffer.from(signature, 'hex'));
}
