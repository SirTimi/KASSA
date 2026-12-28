"use client";

import KassaHeaderActions from "@/components/KassaHeaderActions";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useBrowserSearch, useStoredString } from "@/lib/browser-state";
import { CheckCircle2, Loader2, Menu, ShieldAlert } from "lucide-react";
import KassaSidebar from "@/components/KassaSidebar";
import ReferralPanel from "@/components/ReferralPanel";
import { getInventoryContext } from "@/lib/inventory-client";
import { loadBilling, beginSubscription, verifySubscription, type BillingStatus, type BillingCycle } from "@/lib/kassa-billing";
import {
  getBusinessSettings, updateBusinessSettings, getMerchantBankAccounts,
  addMerchantBankAccount, updateMerchantBankAccount, deleteMerchantBankAccount,
  type BusinessSettings, type MerchantBankAccount,
} from "@/lib/business-settings";
import {
  getBusinessExport, downloadBusinessExport,
  type ExportDateRange, type ExportFormat, type ExportSection,
} from "@/lib/data-export";

const billingCycles: { code: BillingCycle; label: string; period: string }[] = [
  { code: "monthly", label: "Monthly", period: "month" },
  { code: "quarterly", label: "Quarterly", period: "quarter" },
  { code: "annual", label: "Annually", period: "year" },
];
const planDescriptions: Record<string, string> = {
  starter: "For small businesses", growth: "For growing businesses",
  business: "For established businesses", enterprise: "For larger retail operations",
};
const billingMoney = (kobo: number) => "₦" + (kobo / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 });

const navigation = [
  "Business profile",
  "Subscription & Billing",
  "Refer a business",
  "Merchant Payment Details",
  "Notifications",
  "Data Export",
  "Delete Account",
] as const;
type Section = (typeof navigation)[number];

type NotificationKey =
  | "successfulPayments" | "failedPayments" | "lowStockAlerts"
  | "payoutUpdates" | "staffActivity" | "securityAlerts"
  | "productUpdates" | "channelEmail" | "channelInApp" | "channelSms";
type NotificationPreferences = Record<NotificationKey, boolean>;
const defaultNotifications: NotificationPreferences = {
  successfulPayments: true, failedPayments: true, lowStockAlerts: true,
  payoutUpdates: true, staffActivity: false, securityAlerts: true,
  productUpdates: false, channelEmail: true, channelInApp: true, channelSms: false,
};
const notificationRows: { key: NotificationKey; title: string; description: string }[] = [
  { key: "successfulPayments", title: "Successful payments", description: "Alert after a verified payment" },
  { key: "failedPayments", title: "Failed payments", description: "Alert when payment attempts fail" },
  { key: "lowStockAlerts", title: "Low stock", description: "Alert when items need restocking" },
  { key: "payoutUpdates", title: "Merchant payment reviews", description: "Updates to cashier payment confirmations" },
  { key: "staffActivity", title: "Staff activity", description: "Important changes made by staff" },
  { key: "securityAlerts", title: "Security alerts", description: "Important account security events" },
  { key: "productUpdates", title: "Product updates", description: "Inventory and product changes" },
  { key: "channelEmail", title: "Email", description: "Email alert preference" },
  { key: "channelInApp", title: "In-app", description: "Notifications displayed in Kassa" },
  { key: "channelSms", title: "SMS", description: "SMS alert preference" },
];

const exportOptions: { key: ExportSection; label: string }[] = [
  { key: "transactions", label: "Transactions" },
  { key: "productsInventory", label: "Products & Inventory" },
  { key: "customers", label: "Customers" },
  { key: "staff", label: "Staff" },
  { key: "branches", label: "Branches" },
  { key: "reportsAnalytics", label: "Reports & Analytics" },
];

const fieldClass = "w-full min-w-0 rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm text-gray-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100 disabled:bg-gray-50";
const cardClass = "rounded-xl border border-gray-200 bg-white p-4 sm:p-6";

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <button type="button" role="switch" aria-label={label} aria-checked={checked}
      onClick={onChange} className={"relative h-6 w-11 shrink-0 rounded-full transition-colors " +
        (checked ? "bg-emerald-700" : "bg-gray-200")}>
      <span className={"absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all " +
        (checked ? "right-0.5" : "left-0.5")}/>
    </button>
  );
}

export default function SettingsPage() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const billingQuery = new URLSearchParams(useBrowserSearch()).get("billing");
  const billingReturn = billingQuery === "return" || billingQuery === "plans";
  const [sectionChoice, setSection] = useState<Section | null>(null);
  const section = sectionChoice ?? (billingReturn ? "Subscription & Billing" : "Business profile");
  const [isOwner, setIsOwner] = useState(false);
  const [context, setContext] = useState<{ businessId: string; branchId: string } | null>(null);
  const [settings, setSettings] = useState<BusinessSettings | null>(null);
  const [form, setForm] = useState({
    businessName: "", businessType: "", branchAddress: "", branchPhone: "",
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [discountLimit, setDiscountLimit] = useState("10");
  const [accountsResult, setAccountsResult] = useState<{ businessId: string; accounts: MerchantBankAccount[] } | null>(null);
  const merchantAccounts = accountsResult?.businessId === context?.businessId ? accountsResult?.accounts ?? [] : [];
  const accountsLoading = !!context && accountsResult?.businessId !== context.businessId;
  const [accountsSaving, setAccountsSaving] = useState(false);
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [accountForm, setAccountForm] = useState({
    bankName: "", accountNumber: "", accountName: "", isDefault: false,
  });
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const rawPreferences = useStoredString("local", "kassa_local_notification_preferences");
  const [notificationEdits, setNotifications] = useState<NotificationPreferences | null>(null);
  const storedPreferences = { ...defaultNotifications };
  try {
    const stored = JSON.parse(rawPreferences ?? "{}") as Record<string, unknown>;
    for (const key of Object.keys(defaultNotifications) as NotificationKey[]) {
      if (typeof stored?.[key] === "boolean") storedPreferences[key] = stored[key] as boolean;
    }
  } catch { /* Keep default preferences. */ }
  const notifications = notificationEdits ?? storedPreferences;
  const [exportSelections, setExportSelections] = useState<Record<ExportSection, boolean>>({
    transactions: true, productsInventory: true, customers: true,
    staff: true, branches: true, reportsAnalytics: true,
  });
  const [exportFormat, setExportFormat] = useState<ExportFormat>("CSV");
  const [exportDateRange, setExportDateRange] = useState<ExportDateRange>("ALL");
  const [exporting, setExporting] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deletePhrase, setDeletePhrase] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [accountClosed, setAccountClosed] = useState(false);
  const [billingResult, setBillingResult] = useState<{ businessId: string; data: BillingStatus | null } | null>(null);
  const billing = billingResult?.businessId === context?.businessId ? billingResult?.data ?? null : null;
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [billingRefreshing, setBillingRefreshing] = useState(false);
  const billingLoading = billingRefreshing || (!!context && isOwner && billingResult?.businessId !== context.businessId);
  const [billingBusy, setBillingBusy] = useState(false);
  const [billingError, setBillingError] = useState("");
  const [billingMessage, setBillingMessage] = useState("");

  const load = useCallback(() => getInventoryContext().then(async membership => {
    const scope = { businessId: membership.businessId, branchId: membership.branchId };
    const record = await getBusinessSettings(scope.businessId, scope.branchId);
    setIsOwner(membership.myRole === "Owner");
    setContext(scope);
    setSettings(record);
    setForm({
      businessName: record.businessName,
      businessType: record.businessType,
      branchAddress: record.branchAddress,
      branchPhone: record.branchPhone,
    });
    setDiscountLimit(String(record.maxDiscountPercent ?? 10));
    setError("");
  }).catch(cause => {
    setError(cause instanceof Error ? cause.message : "Unable to load settings.");
  }).finally(() => setLoading(false)), []);

  useEffect(() => {
    void load();
    const onBranch = () => { setLoading(true); setError(""); setContext(null); setIsOwner(false); void load(); };
    window.addEventListener("branchChanged", onBranch);
    return () => window.removeEventListener("branchChanged", onBranch);
  }, [load]);

  async function saveProfile() {
    if (!context || saving || loading) return;
    if (!form.businessName.trim()) {
      setError("Enter the business name."); return;
    }
    setSaving(true); setError(""); setSuccess("");
    try {
      const updated = await updateBusinessSettings(context.businessId, {
        businessName: form.businessName.trim(),
        businessType: form.businessType.trim(),
        branchId: context.branchId,
        branchAddress: form.branchAddress.trim(),
        branchPhone: form.branchPhone.trim(),
      });
      setSettings(updated);
      setForm({
        businessName: updated.businessName, businessType: updated.businessType,
        branchAddress: updated.branchAddress, branchPhone: updated.branchPhone,
      });
      setSuccess("Business profile saved to Kassa.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save business settings.");
    } finally { setSaving(false); }
  }

  async function setLowStockEmails(enabled: boolean) {
    if (!context || saving || loading || !isOwner) return;
    setSaving(true); setError(""); setSuccess("");
    try {
      setSettings(await updateBusinessSettings(context.businessId, { lowStockEmails: enabled }));
      setSuccess(enabled ? "Low-stock emails are on." : "Low-stock emails are off.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the low-stock email setting.");
    } finally { setSaving(false); }
  }

  async function saveDiscountLimit() {
    if (!context || saving || loading || !isOwner) return;
    const percent = Number(discountLimit);
    if (!/^\d{1,3}$/.test(discountLimit.trim()) || !Number.isInteger(percent) || percent < 0 || percent > 100) {
      setError("Enter a whole number from 0 to 100 for the discount limit."); return;
    }
    setSaving(true); setError(""); setSuccess("");
    try {
      const updated = await updateBusinessSettings(context.businessId, { maxDiscountPercent: percent });
      setSettings(updated);
      setDiscountLimit(String(updated.maxDiscountPercent));
      setSuccess("Staff discount limit saved.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the discount limit.");
    } finally { setSaving(false); }
  }

  const billingBusinessId = context?.businessId;
  const refreshReceivingAccounts = useCallback(() => {
    if (!billingBusinessId) return Promise.resolve();
    return getMerchantBankAccounts(billingBusinessId).then(accounts => {
      setAccountsResult({ businessId: billingBusinessId, accounts });
    }).catch(cause => {
      setAccountsResult({ businessId: billingBusinessId, accounts: [] });
      setError(cause instanceof Error ? cause.message : "Unable to load receiving accounts.");
    });
  }, [billingBusinessId]);

  useEffect(() => {
    if (section === "Merchant Payment Details") void refreshReceivingAccounts();
  }, [section, refreshReceivingAccounts]);

  function resetAccountForm() {
    setEditingAccountId(null);
    setAccountForm({ bankName: "", accountNumber: "", accountName: "", isDefault: false });
  }

  async function saveReceivingAccount() {
    if (!context || accountsSaving || accountsLoading) return;
    const bankName = accountForm.bankName.trim();
    const accountName = accountForm.accountName.trim();
    if (!bankName || !accountName || !/^\d{10}$/.test(accountForm.accountNumber)) {
      setError("Enter a bank name, 10-digit account number and the merchant account name.");
      return;
    }
    setAccountsSaving(true); setError(""); setSuccess("");
    try {
      const body = { ...accountForm, bankName, accountName };
      if (editingAccountId) {
        await updateMerchantBankAccount(context.businessId, editingAccountId, body);
      } else {
        await addMerchantBankAccount(context.businessId, body);
      }
      resetAccountForm();
      await refreshReceivingAccounts();
      setSuccess("Receiving account saved. The account name is supplied by the business owner and is not bank-verified.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save receiving account.");
    } finally { setAccountsSaving(false); }
  }

  async function makeDefaultReceivingAccount(accountId: string) {
    if (!context || accountsSaving) return;
    setAccountsSaving(true); setError(""); setSuccess("");
    try {
      await updateMerchantBankAccount(context.businessId, accountId, { isDefault: true });
      await refreshReceivingAccounts();
      setSuccess("Default receiving account updated.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to set default account.");
    } finally { setAccountsSaving(false); }
  }

  async function removeReceivingAccount(accountId: string) {
    if (!context || accountsSaving || !window.confirm("Remove this receiving bank account from checkout?")) return;
    setAccountsSaving(true); setError(""); setSuccess("");
    try {
      await deleteMerchantBankAccount(context.businessId, accountId);
      if (editingAccountId === accountId) resetAccountForm();
      await refreshReceivingAccounts();
      setSuccess("Receiving account removed.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove account.");
    } finally { setAccountsSaving(false); }
  }

  const refreshBilling = useCallback(() => {
    if (!billingBusinessId || !isOwner) return Promise.resolve();
    return loadBilling(billingBusinessId).then(data => {
      setBillingResult({ businessId: billingBusinessId, data });
      setBillingError("");
    }).catch(cause => {
      setBillingResult({ businessId: billingBusinessId, data: null });
      setBillingError(cause instanceof Error ? cause.message : "Cannot load KASSA billing.");
    }).finally(() => setBillingRefreshing(false));
  }, [billingBusinessId, isOwner]);

  useEffect(() => {
    if (section === "Subscription & Billing") void refreshBilling();
  }, [section, refreshBilling]);

  async function purchaseSubscription(planCode: string) {
    if (!context || !isOwner || billingBusy || !billing?.configured) return;
    setBillingBusy(true); setBillingError(""); setBillingMessage("");
    try {
      const result = await beginSubscription(context.businessId, planCode);
      window.location.assign(result.authorizationUrl);
    } catch (cause) {
      setBillingError(cause instanceof Error ? cause.message : "Unable to start checkout.");
      await refreshBilling();
    } finally { setBillingBusy(false); }
  }

  async function confirmSubscription(reference: string) {
    if (!context || !isOwner || billingBusy) return;
    setBillingBusy(true); setBillingError(""); setBillingMessage("");
    try {
      const result = await verifySubscription(context.businessId, reference);
      setBillingMessage(result.status === "SUCCEEDED" ?
        (billing?.environment === "test" ? "Sandbox subscription payment verified and recorded. No real money was received." : "KASSA subscription payment verified and recorded.") :
        "Monnify reports: " + result.status + ". No subscription has been activated.");
      await refreshBilling();
    } catch (cause) {
      setBillingError(cause instanceof Error ? cause.message : "Could not verify billing payment.");
    } finally { setBillingBusy(false); }
  }

  async function runExport() {
    if (!context || exporting || loading) return;
    const sections = exportOptions.map((item) => item.key).filter((key) => exportSelections[key]);
    if (!sections.length) {
      setError("Select at least one section to export.");
      return;
    }
    setExporting(true); setError(""); setSuccess("");
    try {
      const snapshot = await getBusinessExport(context.businessId, sections, exportDateRange);
      downloadBusinessExport(snapshot, exportFormat);
      setSuccess("Downloaded your " + exportFormat + " export with " +
        snapshot.datasets.reduce((sum, dataset) => sum + dataset.rows.length, 0) +
        " records. Store the file securely.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not export business data.");
    } finally { setExporting(false); }
  }

  async function closeAccount() {
    if (deleting || accountClosed || deletePhrase !== "DELETE ACCOUNT" || !deletePassword) return;
    const approved = window.confirm(
      "Permanently close your Kassa login? You will lose access immediately. Financial and business records may be retained for audit. This cannot be undone.",
    );
    if (!approved) return;
    setDeleting(true); setError(""); setSuccess("");
    try {
      const response = await fetch("/api/account/delete", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ password: deletePassword, confirmation: deletePhrase }),
        cache: "no-store",
      });
      const result: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = result && typeof result === "object" && "message" in result
          ? (result as { message: unknown }).message : null;
        throw new Error(typeof message === "string" ? message :
          Array.isArray(message) ? message.join(". ") : "Account closure failed.");
      }
      if (!result || typeof result !== "object" ||
          !("closed" in result) || result.closed !== true) {
        throw new Error("Account closure was not confirmed by Kassa.");
      }
      setAccountClosed(true);
      setDeletePassword(""); setDeletePhrase("");
      try {
        localStorage.removeItem("selectedBranchId");
        localStorage.removeItem("selectedBranch");
        localStorage.removeItem("kassa_local_notification_preferences");
      } catch { /* Already signed out server-side */ }
      window.location.assign(new URL("/login?accountClosed=1", window.location.origin).href);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not close account.");
    } finally { setDeleting(false); }
  }

  function toggleNotification(key: NotificationKey) {
    const next = { ...notifications, [key]: !notifications[key] };
    setNotifications(next);
    try { localStorage.setItem("kassa_local_notification_preferences", JSON.stringify(next)); }
    catch { /* Preference can still be used for this browser session. */ }
  }

  return (
    <div className="min-h-screen overflow-x-hidden bg-gray-50">
      <KassaSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)}/>
      <main className="min-h-screen lg:ml-[198px]">
        {/* Match the shared Kassa top navigation design used by New Sale. */}
        <header className="flex min-h-[80px] items-center justify-between gap-4 border-b border-[#E5E7EB] bg-white px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="shrink-0 rounded-md p-1.5 text-[#374151] transition hover:bg-[#F3F4F6] lg:hidden"
              aria-label="Open menu"
            >
              <Menu size={22} />
            </button>
            <h1 className="truncate text-[18px] font-bold text-[#182033] sm:text-[20px] lg:text-[21px]">
              Settings
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-4 lg:gap-5">
            <div className="hidden w-[130px] sm:block sm:w-[150px] lg:w-[162px]">
              <div className="flex h-[34px] w-full items-center justify-between rounded-[9px] border border-[#D8DCE3] bg-white px-3 text-[12px] text-[#374151] sm:text-[13px]">
                <span className="truncate">{settings?.branchName ?? "Main branch"}</span>
              </div>
            </div>

            <KassaHeaderActions />
          </div>
        </header>

        <div className="flex min-w-0 flex-col gap-4 px-4 pb-8 pt-6 sm:px-6 sm:pt-8 lg:flex-row lg:gap-6 lg:px-8 lg:pb-10 lg:pt-12">
          <nav aria-label="Settings sections" className="w-full min-w-0 shrink-0 overflow-x-auto pb-1 lg:w-64 lg:overflow-visible lg:pb-0">
            <div className="flex w-max gap-1 rounded-xl border border-gray-200 bg-white p-2 lg:w-full lg:flex-col">
              {navigation.filter(item => isOwner || item === "Business profile" || item === "Notifications").map((item) => (
                <button type="button" key={item} aria-pressed={section === item}
                  onClick={() => { setSection(item); setError(""); setSuccess(""); }}
                  className={"shrink-0 whitespace-nowrap rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors lg:w-full lg:whitespace-normal " +
                    (section === item
                      ? item === "Delete Account" ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-800"
                      : item === "Delete Account" ? "text-red-600 hover:bg-red-50" : "text-gray-600 hover:bg-gray-50")}>
                  {item}
                </button>
              ))}
            </div>
          </nav>

          <div className="min-w-0 flex-1 space-y-5">
            {loading && <p role="status" className="text-sm text-gray-500">Loading your business settings...</p>}
            {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
            {success && <p role="status" className="flex items-center gap-2 rounded-lg border border-emerald-100 bg-emerald-50 p-3 text-sm text-emerald-800">
              <CheckCircle2 size={17}/> {success}
            </p>}

            {section === "Business profile" && (
              <>
                <section className={cardClass}>
                  <h2 className="mb-1 text-lg font-semibold text-gray-900">Business profile</h2>
                  <p className="mb-6 text-sm text-gray-500">Changes here are saved to your Kassa business and selected branch.</p>
                  <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                    <label className="block text-sm font-medium text-gray-700">
                      Business name
                      <input disabled={loading || saving || !context} className={fieldClass + " mt-2"} maxLength={150}
                        value={form.businessName} onChange={(e) => setForm({ ...form, businessName: e.target.value })}/>
                    </label>
                    <label className="block text-sm font-medium text-gray-700">
                      Business type
                      <input disabled={loading || saving || !context} className={fieldClass + " mt-2"} maxLength={100}
                        value={form.businessType} onChange={(e) => setForm({ ...form, businessType: e.target.value })}/>
                    </label>
                    <label className="block text-sm font-medium text-gray-700">
                      Branch contact phone
                      <input disabled={loading || saving || !context} className={fieldClass + " mt-2"} maxLength={32} type="tel"
                        value={form.branchPhone} onChange={(e) => setForm({ ...form, branchPhone: e.target.value })}/>
                    </label>
                    <label className="block text-sm font-medium text-gray-700">
                      Selected branch
                      <input className={fieldClass + " mt-2"} value={settings?.branchName ?? ""} readOnly/>
                    </label>
                    <label className="block text-sm font-medium text-gray-700 sm:col-span-2">
                      Branch address
                      <input disabled={loading || saving || !context} className={fieldClass + " mt-2"} maxLength={300}
                        value={form.branchAddress} onChange={(e) => setForm({ ...form, branchAddress: e.target.value })}/>
                    </label>
                  </div>
                  <button type="button" onClick={() => void saveProfile()} disabled={loading || saving || !context}
                    className="mt-6 inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-800 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50">
                    {saving && <Loader2 size={16} className="animate-spin"/>} {saving ? "Saving..." : "Save changes"}
                  </button>
                </section>
                {isOwner && (
                  <section className={cardClass}>
                    <h3 className="text-base font-semibold text-gray-900">Staff discount limit</h3>
                    <p className="mt-2 text-sm leading-6 text-gray-600">
                      Only staff whose role includes &ldquo;Apply discounts&rdquo; can discount a sale, and never by more
                      than this percentage of the subtotal. You are not limited. Grant the permission under
                      Staff &amp; Branches, Roles &amp; Permissions.
                    </p>
                    <div className="mt-4 flex flex-wrap items-end gap-3">
                      <label className="block text-sm font-medium text-gray-700">
                        Maximum staff discount (%)
                        <div className="mt-2 w-32">
                          <input type="number" min={0} max={100} step={1} inputMode="numeric"
                            disabled={loading || saving || !context} className={fieldClass}
                            value={discountLimit} onChange={(e) => setDiscountLimit(e.target.value)}/>
                        </div>
                      </label>
                      <button type="button" onClick={() => void saveDiscountLimit()} disabled={loading || saving || !context}
                        className="inline-flex items-center justify-center rounded-lg bg-emerald-800 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50">
                        Save limit
                      </button>
                    </div>
                  </section>
                )}
                <section className={cardClass}>
                  <h3 className="text-base font-semibold text-gray-900">Payment setup</h3>
                  <p className="mt-2 text-sm leading-6 text-gray-600">
                    Customers pay your business directly. Verify receipt before confirming.
                  </p>
                  <Link href="/sales/new" className="mt-3 inline-block text-sm font-semibold text-emerald-800 hover:underline">Go to New Sale</Link>
                </section>
              </>
            )}

            {isOwner && section === "Subscription & Billing" && (
              <div className="space-y-5">
                <section className={cardClass}>
                  <h2 className="text-lg font-semibold text-gray-900">KASSA Subscription & Billing</h2>
                  <p className="mt-2 text-sm text-gray-600">
                    Manage your subscription and billing history.
                  </p>
                  {billingLoading && <p className="mt-3 text-sm text-gray-500">Loading billing information…</p>}
                  {billingError && <p role="alert" className="mt-3 text-sm text-red-700">{billingError}</p>}
                  {billingMessage && <p role="status" className="mt-3 text-sm text-emerald-800">{billingMessage}</p>}
                  {billing && <>
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      <span className={"rounded-lg px-3 py-1.5 text-sm font-semibold " +
                        (billing.subscription.status === "ACTIVE"
                          ? "bg-emerald-100 text-emerald-800" : "bg-amber-50 text-amber-800")}>
                        {billing.subscription.status === "ACTIVE" ? "Active" :
                          billing.subscription.status === "EXPIRED" ? "Expired" : "Not active"}
                      </span>
                      <span className="text-sm text-gray-700">
                        {billing.subscription.planName ?? "No subscription purchased"}
                        {billing.subscription.expiresAt &&
                          " · Expires " + new Date(billing.subscription.expiresAt).toLocaleDateString("en-NG")}
                      </span>
                    </div>
                    <p className="mt-3 text-sm text-gray-700">
                      Current tier: <strong>{billing.entitlement.tier.toUpperCase()}</strong>
                      {" · "}Up to {billing.entitlement.maxBranches} branch(es) and {billing.entitlement.maxStaff} staff account(s){billing.entitlement.ownerIncluded === false ? ", excluding the owner." : ", including the owner."}
                    </p>
                    {billing.scheduled && <p className="mt-2 text-sm text-gray-600">
                      Next plan: {billing.scheduled.planName}{billing.scheduled.startsAt && " · Starts " + new Date(billing.scheduled.startsAt).toLocaleDateString("en-NG")}
                    </p>}
                    <p className="mt-2 text-xs text-gray-500">Manual renewal.</p>
                    {billing.environment === "test" && <p className="mt-2 text-xs text-amber-700">Sandbox checkout: no real funds will be charged.{billing.entitlementEnvironment === "live" ? " Sandbox payments do not activate production subscriptions." : ""}</p>}
                    {!billing.configured && <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                      Subscription payments are currently unavailable.
                    </p>}
                    {billing.pending && <div className="mt-4 rounded-lg border border-amber-200 p-4">
                      <p className="text-sm font-semibold">Payment awaiting verification: {billing.pending.planName}</p>
                      <p className="mt-1 text-xs text-gray-600">Reference: {billing.pending.reference}</p>
                      <div className="mt-3 flex flex-wrap gap-3">
                        {billing.pending.checkoutUrl && <a href={billing.pending.checkoutUrl}
                          rel="noopener noreferrer" target="_blank"
                          className="rounded-lg border border-emerald-700 px-3 py-2 text-sm text-emerald-800">
                          Continue Monnify checkout
                        </a>}
                        <button type="button" onClick={() => void confirmSubscription(billing.pending!.reference)}
                          disabled={billingBusy}
                          className="rounded-lg bg-emerald-800 px-3 py-2 text-sm text-white disabled:opacity-50">
                          Verify payment
                        </button>
                      </div>
                    </div>}
                  </>}
                  <button type="button" onClick={() => { setBillingRefreshing(true); setBillingError(""); void refreshBilling(); }} disabled={billingLoading}
                    className="mt-4 text-sm font-semibold text-emerald-800 disabled:opacity-50">
                    Refresh subscription status
                  </button>
                </section>
                {billing && <section className={cardClass}>
                  <h3 className="text-xl font-bold text-gray-900">Choose your subscription</h3>
                  <p className="mt-1 text-sm text-gray-500">Flexible plans for every business size.</p>
                  {billing.plans.some(plan => !!plan.billingCycle) ? <>
                    <div className="mt-4 inline-flex max-w-full rounded-xl bg-emerald-50 p-1 gap-1">
                      {billingCycles.map(cycle => <button key={cycle.code} type="button"
                        aria-pressed={billingCycle === cycle.code}
                        onClick={() => setBillingCycle(cycle.code)}
                        className={"rounded-lg px-3 py-2 text-sm font-semibold " +
                          (billingCycle === cycle.code ? "bg-emerald-800 text-white" : "text-emerald-900")}>
                        {cycle.label}
                      </button>)}
                    </div>
                    {billingCycle !== "monthly" && <p className="mt-3 text-sm font-semibold text-emerald-800">
                      Save {billing.plans.find(p => p.billingCycle === billingCycle)?.discountPercent ?? 0}% with {billingCycle === "annual" ? "annual" : "quarterly"} billing
                    </p>}
                    {billing.subscription.status === "ACTIVE" && <p className="mt-3 text-xs text-gray-600">Renewing adds time after your current period. Upgrading to a bigger plan starts at once, with credit for the time you have not used.</p>}
                    <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                      {billing.plans.filter(plan => plan.billingCycle === billingCycle).map(plan =>
                        <div key={plan.code} className={"flex flex-col rounded-2xl border bg-white p-4 " +
                          (plan.tier === "growth" ? "border-2 border-emerald-700" : "border-gray-200")}>
                          <div className="min-h-5">{plan.tier === "growth" && <span className="text-xs font-bold text-emerald-800">RECOMMENDED</span>}</div>
                          <h4 className="text-xl font-bold text-gray-900">{plan.tierName || plan.name}</h4>
                          <p className="mt-1 text-xs text-gray-500">{planDescriptions[plan.tier || ""]}</p>
                          <p className="mt-4 text-2xl font-bold text-emerald-800">{billingMoney(plan.amountKobo)}</p>
                          <p className="text-xs text-gray-500">per {billingCycles.find(c => c.code === billingCycle)?.period} · {plan.durationDays} days</p>
                          {!!plan.savingsKobo && <p className="mt-1 text-xs font-semibold text-emerald-700">Save {billingMoney(plan.savingsKobo)}</p>}
                          <div className="mt-4 flex flex-wrap gap-2 border-t border-gray-100 pt-3">
                            <span className="rounded-md bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-900">{plan.entitlement.maxBranches} {plan.entitlement.maxBranches === 1 ? "branch" : "branches"}</span>
                            <span className="rounded-md bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-900">{plan.entitlement.maxStaff} staff</span>
                          </div>
                          <p className="mt-2 text-xs text-gray-500">Owner account at no extra cost</p>
                          <ul className="my-4 flex-1 space-y-2 text-sm text-gray-600">
                            {["Sales & inventory", "Customer management", "Reports & analytics", "Offline sales", "Digital receipts", "Gross profit & data export"].map(feature =>
                              <li key={feature} className="flex items-start gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />{feature}</li>)}
                          </ul>
                          <button type="button" disabled={billingBusy || !billing.configured}
                            onClick={() => void purchaseSubscription(plan.code)}
                            className="w-full rounded-lg bg-emerald-800 px-3 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                            {billing.subscription.status === "ACTIVE" ? "Renew with " : "Choose "}{plan.tierName || plan.name}
                          </button>
                        </div>)}
                    </div>
                    <p className="mt-4 text-xs text-gray-500">All plans include core features. Staff permissions apply.</p>
                    <p className="mt-1 text-xs text-gray-500">
                      A higher plan starts as soon as it is paid for, and unused time on your current plan is added to it as extra days.
                      Renewals and lower plans begin when your current plan ends.
                      {billing.pending ? " Choosing a different plan replaces your unpaid invoice." : ""}
                    </p>
                  </> : <p className="mt-4 text-sm text-gray-600">Subscription plans are currently unavailable.</p>}
                </section>}
                <section className={cardClass}>
                  <h3 className="text-base font-semibold text-gray-900">Billing history</h3>
                  {!billing?.history.length && <p className="mt-3 text-sm text-gray-500">No subscription payments recorded.</p>}
                  <div className="mt-3 space-y-2">
                    {billing?.history.map(charge => <div key={charge.id}
                      className="flex flex-wrap justify-between gap-3 rounded-lg border border-gray-200 p-3 text-sm">
                      <div><p className="font-semibold">{charge.planName}</p>
                        <p className="text-xs text-gray-500">{new Date(charge.createdAt).toLocaleDateString("en-NG")}{charge.environment === "test" ? " · Non-live" : ""}</p>
                      </div>
                      <div className="text-right">
                        <p>{"₦" + (charge.amountKobo / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}</p>
                        <p className="text-xs text-gray-500">{charge.status}</p>
                      </div>
                    </div>)}
                  </div>
                </section>
              </div>
            )}

            {isOwner && section === "Refer a business" && context && <ReferralPanel businessId={context.businessId}/>}

            {isOwner && section === "Merchant Payment Details" && (
              <section className={cardClass}>
                <h2 className="text-lg font-semibold text-gray-900">Business Bank Accounts</h2>
                <p className="mt-2 text-sm leading-6 text-gray-600">
                  Add the accounts customers can pay directly. You can use any Nigerian bank or supported
                  receiving institution; KASSA does not hold or settle customer funds.
                </p>
                <p className="mt-2 text-xs text-amber-800">
                  Account names are entered by you, not verified against bank records.
                  Adding an account does not activate automatic incoming-payment notifications.
                </p>

                <div className="mt-5 space-y-3">
                  {accountsLoading && <p className="text-sm text-gray-500">Loading receiving accounts…</p>}
                  {!accountsLoading && merchantAccounts.length === 0 && (
                    <p className="rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm text-gray-600">
                      No receiving account saved yet. Add your first business account below.
                    </p>
                  )}
                  {merchantAccounts.map(account => (
                    <div key={account.id} className={"rounded-xl border p-4 " +
                      (account.isDefault ? "border-emerald-300 bg-emerald-50" : "border-gray-200 bg-white")}>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-gray-900">{account.bankName}</p>
                          <p className="mt-1 font-mono text-sm text-gray-800">{account.accountNumber}</p>
                          <p className="mt-1 text-sm text-gray-600">{account.accountName}</p>
                          {account.isDefault && <span className="mt-2 inline-block rounded-full bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white">Default checkout account</span>}
                        </div>
                        <div className="flex flex-wrap gap-2 text-xs font-semibold">
                          {!account.isDefault && <button type="button" disabled={accountsSaving}
                            onClick={() => void makeDefaultReceivingAccount(account.id)}
                            className="rounded-lg border border-emerald-600 px-3 py-2 text-emerald-800 disabled:opacity-50">
                            Make default
                          </button>}
                          <button type="button" disabled={accountsSaving}
                            onClick={() => {
                              setEditingAccountId(account.id);
                              setAccountForm({ bankName: account.bankName, accountNumber: account.accountNumber,
                                accountName: account.accountName, isDefault: account.isDefault });
                              setError(""); setSuccess("");
                            }}
                            className="rounded-lg border border-gray-300 px-3 py-2 text-gray-700 disabled:opacity-50">Edit</button>
                          <button type="button" disabled={accountsSaving}
                            onClick={() => void removeReceivingAccount(account.id)}
                            className="rounded-lg border border-red-200 px-3 py-2 text-red-700 disabled:opacity-50">Remove</button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-6 border-t border-gray-200 pt-5">
                  <h3 className="text-base font-semibold text-gray-900">{editingAccountId ? "Edit bank account" : "Add bank account"}</h3>
                  <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <label className="block text-sm font-medium text-gray-700">Bank name (any bank)
                      <input className={fieldClass + " mt-2"} maxLength={120}
                        placeholder="Type your bank or digital bank name"
                        value={accountForm.bankName} onChange={e => setAccountForm(v => ({ ...v, bankName: e.target.value }))}/>
                    </label>
                    <label className="block text-sm font-medium text-gray-700">Account number
                      <input className={fieldClass + " mt-2"} maxLength={10} inputMode="numeric"
                        autoComplete="off" placeholder="10-digit account number"
                        value={accountForm.accountNumber}
                        onChange={e => setAccountForm(v => ({ ...v, accountNumber: e.target.value.replace(/\D/g, "").slice(0, 10) }))}/>
                    </label>
                    <label className="block text-sm font-medium text-gray-700 sm:col-span-2">Account holder name
                      <input className={fieldClass + " mt-2"} maxLength={150}
                        placeholder="Name on your receiving account"
                        value={accountForm.accountName} onChange={e => setAccountForm(v => ({ ...v, accountName: e.target.value }))}/>
                    </label>
                  </div>
                  <label className="mt-4 flex items-center gap-2 text-sm text-gray-700">
                    <input type="checkbox" className="accent-emerald-700" checked={accountForm.isDefault}
                      onChange={e => setAccountForm(v => ({ ...v, isDefault: e.target.checked }))}/>
                    Show as default bank account at checkout
                  </label>
                  <div className="mt-5 flex flex-wrap gap-2">
                    <button type="button" onClick={() => void saveReceivingAccount()}
                      disabled={!context || accountsLoading || accountsSaving}
                      className="rounded-lg bg-emerald-800 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50">
                      {accountsSaving ? "Saving…" : editingAccountId ? "Save account changes" : "Add bank account"}
                    </button>
                    {editingAccountId && <button type="button" onClick={resetAccountForm}
                      className="rounded-lg border border-gray-200 px-5 py-3 text-sm text-gray-700">Cancel edit</button>}
                  </div>
                </div>
              </section>
            )}

            {section === "Notifications" && isOwner && settings && (
              <section className={cardClass}>
                <h2 className="text-lg font-semibold text-gray-900">Low-stock alerts</h2>
                <div className="mt-4 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900">Email me when a product runs low</p>
                    <p className="mt-1 text-xs text-gray-500">
                      One email to the business owner each time a sale takes a product down to its low-stock level.
                      Low products are always listed on the dashboard, whether this is on or off.
                    </p>
                  </div>
                  <Toggle label="Low-stock emails" checked={settings.lowStockEmails !== false}
                    onChange={() => void setLowStockEmails(settings.lowStockEmails === false)}/>
                </div>
              </section>
            )}

            {section === "Notifications" && (
              <section className={cardClass}>
                <h2 className="text-lg font-semibold text-gray-900">Notification preferences</h2>
                <p className="mt-2 text-sm text-gray-500">Preferences saved in this browser. Message delivery unavailable.</p>
                <div className="mt-5 divide-y divide-gray-100">
                  {notificationRows.map((item) => (
                    <div key={item.key} className="flex items-center justify-between gap-4 py-4">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-gray-900">{item.title}</p>
                        <p className="mt-1 text-xs text-gray-500">{item.description}</p>
                      </div>
                      <Toggle label={item.title} checked={notifications[item.key]} onChange={() => toggleNotification(item.key)}/>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {isOwner && section === "Data Export" && (
              <section className={cardClass}>
                <h2 className="text-lg font-semibold text-gray-900">Data export</h2>
                <p className="mt-2 text-sm leading-6 text-gray-600">
                  Download real records belonging to this business. The file is prepared
                  securely by Kassa, and it is not shared with other merchants.
                </p>
                <p className="mt-3 text-xs text-amber-800">
                  Exports can contain private customer and staff details. Store them securely.
                  Large sections are downloaded in batches and joined into one complete file, so a big
                  export can take a little while. Very large exports may ask you to pick a shorter date range.
                </p>
                <fieldset className="mt-5">
                  <legend className="text-sm font-semibold text-gray-900">Select data</legend>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    {exportOptions.map((item) => (
                      <label key={item.key}
                        className="flex cursor-pointer items-center gap-3 rounded-lg border border-gray-200 px-4 py-3 text-sm text-gray-700">
                        <input type="checkbox" className="h-4 w-4 accent-emerald-700"
                          checked={exportSelections[item.key]}
                          onChange={() => setExportSelections((current) => ({
                            ...current, [item.key]: !current[item.key],
                          }))}/>
                        {item.label}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  <label className="text-sm font-medium text-gray-700">
                    Export format
                    <select className={fieldClass + " mt-2"} value={exportFormat}
                      onChange={(event) => setExportFormat(event.target.value as ExportFormat)}>
                      <option value="CSV">CSV</option>
                      <option value="XLSX">Excel (XLSX)</option>
                      <option value="PDF">PDF</option>
                    </select>
                  </label>
                  <label className="text-sm font-medium text-gray-700">
                    Date range
                    <select className={fieldClass + " mt-2"} value={exportDateRange}
                      onChange={(event) => setExportDateRange(event.target.value as ExportDateRange)}>
                      <option value="ALL">All available data</option>
                      <option value="LAST_30_DAYS">Last 30 days</option>
                      <option value="LAST_90_DAYS">Last 90 days</option>
                      <option value="THIS_YEAR">This year</option>
                    </select>
                  </label>
                </div>
                <p className="mt-3 text-xs text-gray-500">
                  Date filtering applies to transactions and newly created customers.
                  Products, current stock, staff and branches represent the present business snapshot.
                  Non-live payments are labelled separately.
                </p>
                <button type="button" onClick={() => void runExport()}
                  disabled={loading || !context || exporting}
                  className="mt-5 inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-800 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50">
                  {exporting && <Loader2 size={16} className="animate-spin"/>}
                  {exporting ? "Preparing export..." : "Export selected data"}
                </button>
              </section>
            )}

            {isOwner && section === "Delete Account" && (
              <section className={cardClass}>
                <h2 className="flex items-center gap-2 text-lg font-semibold text-red-700">
                  <ShieldAlert size={20}/> Permanently close your account
                </h2>
                <p className="mt-3 text-sm leading-6 text-gray-700">
                  This closes your own Kassa login, revokes your sessions and removes your
                  identifying profile details. You will be signed out immediately and cannot
                  restore the account.
                </p>
                <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
                  <strong>Important:</strong> Business records and historical financial transactions
                  are preserved for accounting and audit integrity. Closing your login does
                  not automatically delete merchant businesses, staff, customers or sales.
                  If you manage a team, arrange access for another owner before closure.
                </div>
                <div className="mt-5 space-y-4">
                  <label className="block text-sm font-semibold text-gray-800">
                    Enter your current password to confirm your identity
                    <input type="password" autoComplete="current-password"
                      className={fieldClass + " mt-2"} value={deletePassword}
                      onChange={(event) => setDeletePassword(event.target.value)}
                      maxLength={128} disabled={deleting || accountClosed}/>
                  </label>
                  <label className="block text-sm font-semibold text-gray-800">
                    Type DELETE ACCOUNT exactly
                    <input className={fieldClass + " mt-2"} value={deletePhrase}
                      placeholder="DELETE ACCOUNT" autoComplete="off"
                      onChange={(event) => setDeletePhrase(event.target.value)}
                      disabled={deleting || accountClosed}/>
                  </label>
                </div>
                <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                  <button type="button" onClick={() => { setSection("Business profile"); setDeletePassword(""); setDeletePhrase(""); }}
                    disabled={deleting} className="rounded-lg border border-gray-200 px-5 py-3 text-sm font-semibold text-gray-700 disabled:opacity-50">
                    Cancel
                  </button>
                  <button type="button" onClick={() => void closeAccount()}
                    disabled={!deletePassword || deletePhrase !== "DELETE ACCOUNT" || deleting || accountClosed}
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-red-600 px-5 py-3 text-sm font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50">
                    {deleting && <Loader2 size={16} className="animate-spin"/>}
                    {deleting ? "Closing account..." : "Permanently close my Kassa account"}
                  </button>
                </div>
                {accountClosed && (
                  <p role="status" className="mt-4 text-sm font-medium text-gray-600">
                    Your account has been closed. Redirecting to sign-in.
                  </p>
                )}
              </section>
            )}
          </div>
        </div>
      <footer className="flex flex-wrap gap-x-5 gap-y-2 px-6 py-5 text-sm text-emerald-800">
          <Link href="/privacy">Privacy Policy</Link>
          <Link href="/terms">Terms of Use</Link>
          <Link href="/delete-account">Delete my account</Link>
        </footer>
      </main>
    </div>
  );
}
