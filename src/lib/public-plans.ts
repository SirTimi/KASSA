// The price list shown to visitors, read from the API so it always matches
// what the admin panel has set. Server-side only.
import "server-only";
import { forwardToBackend } from "@/lib/kassa-server";

export type PublicFeature = "customers" | "reports" | "grossProfit" | "dataExport";
export type PublicTier = {
  code: string; name: string; monthlyKobo: number; maxBranches: number; maxStaff: number;
  ownerIncluded: boolean; features: Record<PublicFeature, boolean>;
};
export type PublicCycle = { code: string; label: string; months: number; durationDays: number; discountPercent: number };
export type PublicPricing = { free: PublicTier; tiers: PublicTier[]; cycles: PublicCycle[] };

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
function isTier(value: unknown): value is PublicTier {
  if (!value || typeof value !== "object") return false;
  const tier = value as Record<string, unknown>;
  const features = tier.features as Record<string, unknown> | null;
  return typeof tier.code === "string" && typeof tier.name === "string" && isCount(tier.monthlyKobo) &&
    isCount(tier.maxBranches) && isCount(tier.maxStaff) && typeof tier.ownerIncluded === "boolean" &&
    !!features && typeof features === "object" &&
    ["customers", "reports", "grossProfit", "dataExport"].every(key => typeof features[key] === "boolean");
}
function isCycle(value: unknown): value is PublicCycle {
  if (!value || typeof value !== "object") return false;
  const cycle = value as Record<string, unknown>;
  return typeof cycle.code === "string" && typeof cycle.label === "string" && isCount(cycle.months) && cycle.months > 0 &&
    isCount(cycle.durationDays) && isCount(cycle.discountPercent) && cycle.discountPercent < 100;
}

/** Current prices, or null when they cannot be read. The page then shows no figures instead of possibly wrong ones. */
export async function loadPublicPricing(): Promise<PublicPricing | null> {
  try {
    const result = await forwardToBackend("/public/plans", { timeoutMs: 4000 });
    if (result.status !== 200 || !result.body || typeof result.body !== "object") return null;
    const body = result.body as { free?: unknown; tiers?: unknown; cycles?: unknown };
    if (!isTier(body.free) || !Array.isArray(body.tiers) || !body.tiers.length || !body.tiers.every(isTier)) return null;
    if (!Array.isArray(body.cycles) || !body.cycles.length || !body.cycles.every(isCycle)) return null;
    return { free: body.free, tiers: body.tiers, cycles: body.cycles };
  } catch { return null; }
}
