// Browser-side calls for the KASSA admin panel. Money is in kobo.
import { kassaSend } from "@/lib/kassa-client";

export type AdminRole = "SUPPORT" | "FINANCE" | "SUPER";
export type AdminMe = { email: string; fullName: string; role: AdminRole; canChangePlans: boolean; canManageAdmins: boolean; twoStep: { enrolled: boolean; verified: boolean } };
export type PlanFeature = "customers" | "reports" | "grossProfit" | "dataExport";
export const PLAN_FEATURES: { key: PlanFeature; label: string }[] = [
  { key: "customers", label: "Customers" }, { key: "reports", label: "Reports" },
  { key: "grossProfit", label: "Gross profit" }, { key: "dataExport", label: "Data export" },
];
export type AdminTier = {
  code: "free" | "starter" | "growth" | "business" | "enterprise"; name: string; monthlyKobo: number;
  maxBranches: number; maxStaff: number; ownerIncluded: boolean; features: Record<PlanFeature, boolean>;
};
export type AdminPlan = { code: string; tier: string; tierName: string; billingCycle: "monthly" | "quarterly" | "annual"; amountKobo: number; discountPercent: number };
export type AdminPlans = {
  version: string; tiers: AdminTier[]; quarterlyDiscountPercent: number; annualDiscountPercent: number;
  plans: AdminPlan[]; canChange: boolean;
};
export type AdminLogEntry = { id: string; adminEmail: string; action: string; summary: string; reason: string | null; createdAt: string };

export class AdminAccessError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function adminGet<T>(path: string): Promise<T> {
  let response: Response;
  try { response = await fetch("/api/admin/" + path, { cache: "no-store", credentials: "same-origin" }); }
  catch { throw new Error("Cannot connect to KASSA. Check your internet connection."); }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = body && typeof body === "object" && "message" in body ? (body as { message: unknown }).message : null;
    // The 12-hour panel session ran out while a page was open: reload, and the layout asks for a code.
    const code = body && typeof body === "object" && "code" in body ? (body as { code: unknown }).code : null;
    if (path !== "me" && (code === "ADMIN_TWO_STEP_REQUIRED" || code === "ADMIN_TWO_STEP_SETUP") && typeof window !== "undefined") window.location.reload();
    throw new AdminAccessError(typeof message === "string" ? message : "The admin panel could not be loaded.", response.status);
  }
  return body as T;
}

export const adminMe = () => adminGet<AdminMe>("me");
export const adminPlans = () => adminGet<AdminPlans>("plans");
export const adminLog = () => adminGet<AdminLogEntry[]>("audit-log?limit=100");
export function saveAdminPlans(payload: Pick<AdminPlans, "version" | "tiers" | "quarterlyDiscountPercent" | "annualDiscountPercent"> & { reason: string }) {
  return kassaSend<AdminPlans & { changes: string[] }>("PATCH", "/api/admin/plans", payload);
}

export type AdminBusinessRow = {
  id: string; name: string; createdAt: string; owner: { fullName: string; email: string } | null;
  branches: number; people: number; plan: { planName: string; expiresAt: string | null } | null;
};
export type AdminBusinessList = { total: number; page: number; pageSize: number; businesses: AdminBusinessRow[] };
export type AdminBusiness = {
  id: string; name: string; type: string | null; createdAt: string;
  owner: { fullName: string; email: string; emailVerified: boolean } | null;
  branches: number; people: number; planName: string; coveredUntil: string | null;
  entitlement: { tier: string; maxBranches: number; maxStaff: number; ownerIncluded: boolean; features: Record<PlanFeature, boolean>; expiresAt: string | null };
  payments: { id: string; planName: string; amountKobo: number; durationDays: number; status: string; grantedByAdmin: boolean; periodStart: string | null; periodEnd: string | null; createdAt: string }[];
  grantTiers: { code: string; name: string }[]; canGrant: boolean; maxGrantDays: number;
};
export const adminBusinesses = (search: string, page: number) =>
  adminGet<AdminBusinessList>("businesses?" + new URLSearchParams({ ...(search.trim() ? { search: search.trim() } : {}), page: String(page) }).toString());
export const adminBusiness = (id: string) => adminGet<AdminBusiness>("businesses/" + encodeURIComponent(id));
export function grantAdminPlan(businessId: string, payload: { tier: string; days: number; reason: string }) {
  return kassaSend<{ summary: string; periodStart: string; periodEnd: string; extended: boolean }>("POST", "/api/admin/businesses/" + encodeURIComponent(businessId) + "/grant-plan", payload);
}

export const ADMIN_ROLE_NAMES: Record<AdminRole, string> = { SUPPORT: "Support", FINANCE: "Finance", SUPER: "Super admin" };
export const ADMIN_ROLE_POWERS: Record<AdminRole, string> = {
  SUPPORT: "Sees the panel and answers support. Cannot change anything.",
  FINANCE: "Also changes plans and pricing, and grants plans.",
  SUPER: "Also adds, changes and removes administrators.",
};
export type AdminMember = { id: string; email: string; fullName: string; role: AdminRole; isYou: boolean; twoStep: boolean };
type TeamChange = { summary: string };
export const adminTeam = () => adminGet<AdminMember[]>("admins");
export const addAdmin = (payload: { email: string; role: AdminRole; reason: string }) => kassaSend<TeamChange>("POST", "/api/admin/admins", payload);
export const changeAdminRole = (id: string, payload: { role: AdminRole; reason: string }) => kassaSend<TeamChange>("PATCH", "/api/admin/admins/" + encodeURIComponent(id), payload);
export const resetAdminTwoStep = (id: string, payload: { reason: string }) => kassaSend<TeamChange>("POST", "/api/admin/admins/" + encodeURIComponent(id) + "/reset-two-step", payload);
export const removeAdmin = (id: string, payload: { reason: string }) => kassaSend<TeamChange>("POST", "/api/admin/admins/" + encodeURIComponent(id) + "/remove", payload);

// Dashboard figures: about KASSA itself, never a business's sales.
export type AdminStats = {
  totals: { accounts: number; businesses: number; payingBusinesses: number; paymentsAwaiting: number; suspendedAccounts: number };
  days: string[]; signups: { accounts: number[]; businesses: number[] };
  payments: { paid: number[]; awaiting: number[]; notCompleted: number[] };
  plans: { code: string; name: string; businesses: number }[];
  income: { month: string; kobo: number }[] | null;
};
export const adminStats = () => adminGet<AdminStats>("stats");

export type AdminPayment = {
  id: string; reference: string; business: { id: string; name: string }; planName: string; amountKobo: number; status: string;
  grantedByAdmin: boolean; recheckable: boolean; createdAt: string; confirmedAt: string | null; periodEnd: string | null;
};
export type AdminPaymentList = { total: number; page: number; pageSize: number; awaiting: number; canRecheck: boolean; payments: AdminPayment[] };
export const adminPayments = (query: { status: string; search: string; page: number }) =>
  adminGet<AdminPaymentList>("payments?" + new URLSearchParams({ ...(query.status ? { status: query.status } : {}), ...(query.search.trim() ? { search: query.search.trim() } : {}), page: String(query.page) }).toString());
export const recheckAdminPayment = (id: string) => kassaSend<{ status: string; changed: boolean; message: string }>("POST", "/api/admin/payments/" + encodeURIComponent(id) + "/recheck", {});

export type AdminUser = {
  id: string; email: string; fullName: string; createdAt: string; emailVerified: boolean; isAdmin: boolean; isYou: boolean;
  suspendedAt: string | null; suspendedReason: string | null; businesses: { id: string; name: string; role: string }[];
};
export type AdminUserList = { total: number; page: number; pageSize: number; canSuspend: boolean; users: AdminUser[] };
export const adminUsers = (query: { search: string; suspended: boolean; page: number }) =>
  adminGet<AdminUserList>("users?" + new URLSearchParams({ ...(query.search.trim() ? { search: query.search.trim() } : {}), ...(query.suspended ? { suspended: "1" } : {}), page: String(query.page) }).toString());
export const setUserSuspended = (id: string, suspend: boolean, reason: string) =>
  kassaSend<{ summary: string }>("POST", "/api/admin/users/" + encodeURIComponent(id) + (suspend ? "/suspend" : "/unsuspend"), { reason });

// Two-step sign-in
export const beginTwoStepSetup = () => kassaSend<{ secret: string; otpauthUrl: string }>("POST", "/api/admin/two-step/setup", {});
export const confirmTwoStepSetup = (code: string) => kassaSend<{ expiresAt: string; recoveryCodes: string[] }>("POST", "/api/admin/two-step/confirm", { code });
export const verifyTwoStep = (code: string) => kassaSend<{ expiresAt: string; recoveryCodesLeft: number | null }>("POST", "/api/admin/two-step/verify", { code });
export const lockAdminPanel = () => kassaSend<{ locked: boolean }>("POST", "/api/admin/two-step/lock", {});

export const naira = (kobo: number) => "₦" + (kobo / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 });
/** The price a business pays for a plan and period under the given settings. Mirrors the server's sum. */
export function planPriceKobo(monthlyKobo: number, months: number, discountPercent: number): number {
  return monthlyKobo * months * (100 - discountPercent) / 100;
}
