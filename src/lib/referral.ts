// Referral scheme, browser side. A referral link is /sign-up?ref=CODE. The code
// is remembered on this device until the new business is set up, because
// sign-up, email verification and setup can happen on different days.

const KEY = "kassa_referral";
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const CODE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/;

/** The code in the form the server stores, or null when it cannot be a KASSA code. */
export function cleanReferral(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return CODE.test(code) ? code : null;
}

export function referralLink(origin: string, code: string): string {
  return origin.replace(/\/$/, "") + "/sign-up?ref=" + encodeURIComponent(code);
}

/** Reads what was stored; `now` is passed in so the 30-day rule can be tested. */
export function readStoredReferral(raw: string | null, now: number): string | null {
  if (!raw) return null;
  try {
    const stored: unknown = JSON.parse(raw);
    if (!stored || typeof stored !== "object" || !("code" in stored) || !("at" in stored)) return null;
    const { code, at } = stored as { code: unknown; at: unknown };
    if (typeof at !== "number" || now - at > MAX_AGE_MS || now < at - 60_000) return null;
    return cleanReferral(code);
  } catch { return null; }
}

export function rememberReferral(value: unknown): string | null {
  const code = cleanReferral(value);
  if (!code) return null;
  try { localStorage.setItem(KEY, JSON.stringify({ code, at: Date.now() })); } catch { /* Storage may be unavailable. */ }
  return code;
}

export function storedReferral(): string | null {
  try { return readStoredReferral(localStorage.getItem(KEY), Date.now()); } catch { return null; }
}

export function clearReferral(): void {
  try { localStorage.removeItem(KEY); } catch { /* Nothing to clear. */ }
}

export type ReferralSummary = {
  code: string; signedUp: number; subscribed: number;
  referrals: { businessName: string; joinedAt: string; subscribed: boolean; firstPaidAt: string | null }[];
};

export async function loadReferrals(businessId: string): Promise<ReferralSummary> {
  const response = await fetch("/api/businesses/" + encodeURIComponent(businessId) + "/referrals",
    { cache: "no-store", credentials: "same-origin" });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok || !body || typeof body !== "object" || !("code" in body)) {
    const message = body && typeof body === "object" && "message" in body ? (body as { message: unknown }).message : null;
    throw new Error(typeof message === "string" ? message : "Your referral details could not be loaded.");
  }
  return body as ReferralSummary;
}
