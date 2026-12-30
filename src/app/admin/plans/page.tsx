"use client";

import { useEffect, useMemo, useState } from "react";
import { adminPlans, naira, planPriceKobo, PLAN_FEATURES, saveAdminPlans, type AdminPlans, type AdminTier, type PlanFeature } from "@/lib/admin-client";

// What is being typed. Numbers stay as text until they are checked, so a
// half-typed value is never silently turned into something else.
type DraftTier = { code: AdminTier["code"]; name: string; price: string; branches: string; staff: string; features: Record<PlanFeature, boolean> };
type Draft = { tiers: DraftTier[]; quarterly: string; annual: string };

const toDraft = (plans: AdminPlans): Draft => ({
  tiers: plans.tiers.map(tier => ({
    code: tier.code, name: tier.name, price: String(tier.monthlyKobo / 100),
    branches: String(tier.maxBranches), staff: String(tier.maxStaff), features: { ...tier.features },
  })),
  quarterly: String(plans.quarterlyDiscountPercent), annual: String(plans.annualDiscountPercent),
});
const wholeNumber = (text: string) => /^\d{1,9}$/.test(text.trim()) ? Number(text.trim()) : null;

/** The draft as numbers, or the first thing that is not a usable number. The server applies the full rules. */
function readDraft(draft: Draft, saved: AdminPlans): { tiers: AdminTier[]; quarterly: number; annual: number } | { problem: string } {
  const tiers: AdminTier[] = [];
  for (const row of draft.tiers) {
    const original = saved.tiers.find(tier => tier.code === row.code)!;
    const label = row.name.trim() || original.name;
    const price = row.code === "free" ? 0 : wholeNumber(row.price);
    const branches = wholeNumber(row.branches), staff = wholeNumber(row.staff);
    if (price === null) return { problem: label + ": enter the monthly price in whole naira, digits only." };
    if (branches === null || branches < 1) return { problem: label + ": enter the number of branches." };
    if (staff === null || staff < 1) return { problem: label + ": enter the number of staff." };
    tiers.push({ code: row.code, name: row.name.trim(), monthlyKobo: price * 100, maxBranches: branches, maxStaff: staff, ownerIncluded: original.ownerIncluded, features: row.features });
  }
  const quarterly = wholeNumber(draft.quarterly), annual = wholeNumber(draft.annual);
  if (quarterly === null || quarterly > 90) return { problem: "Quarterly discount: enter a whole number from 0 to 90." };
  if (annual === null || annual > 90) return { problem: "Annual discount: enter a whole number from 0 to 90." };
  return { tiers, quarterly, annual };
}

const periods = [
  { label: "Monthly", days: 30, months: 1, discount: () => 0 },
  { label: "Quarterly", days: 90, months: 3, discount: (v: { quarterly: number }) => v.quarterly },
  { label: "Annual", days: 365, months: 12, discount: (v: { annual: number }) => v.annual },
] as const;
const inputClass = "w-full rounded-lg border border-gray-300 px-2.5 py-2 text-sm disabled:bg-gray-50 disabled:text-gray-600";

export default function AdminPlansPage() {
  const [saved, setSaved] = useState<AdminPlans | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<string[] | null>(null);

  useEffect(() => {
    let current = true;
    adminPlans().then(result => { if (current) { setSaved(result); setDraft(toDraft(result)); } })
      .catch(cause => { if (current) setError(cause instanceof Error ? cause.message : "Could not load the plans."); });
    return () => { current = false; };
  }, []);

  const values = useMemo(() => saved && draft ? readDraft(draft, saved) : null, [saved, draft]);
  const before = useMemo(() => saved ? { quarterly: saved.quarterlyDiscountPercent, annual: saved.annualDiscountPercent } : null, [saved]);
  const changed = !!saved && !!draft && JSON.stringify(toDraft(saved)) !== JSON.stringify(draft);

  if (!saved || !draft) return <>
    <h1 className="text-2xl font-bold">Plans &amp; pricing</h1>
    {error ? <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>
      : <p role="status" className="mt-4 text-sm text-gray-500">Loading…</p>}
  </>;

  const canChange = saved.canChange;
  const setTier = (code: string, change: Partial<DraftTier>) => {
    setDone(null);
    setDraft(now => now && { ...now, tiers: now.tiers.map(tier => tier.code === code ? { ...tier, ...change } : tier) });
  };
  const setDiscount = (key: "quarterly" | "annual", value: string) => { setDone(null); setDraft(now => now && { ...now, [key]: value }); };

  const save = async () => {
    if (busy || !values) return;
    setError(""); setDone(null);
    if ("problem" in values) { setError(values.problem); return; }
    if (reason.trim().length < 5) { setError("Give a reason for this change. It is kept in the admin log."); return; }
    setBusy(true);
    try {
      const result = await saveAdminPlans({ version: saved.version, reason: reason.trim(), tiers: values.tiers,
        quarterlyDiscountPercent: values.quarterly, annualDiscountPercent: values.annual });
      setSaved(result); setDraft(toDraft(result)); setReason(""); setDone(result.changes);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The change could not be saved."); }
    finally { setBusy(false); }
  };

  return <>
    <h1 className="text-2xl font-bold">Plans &amp; pricing</h1>
    <p className="mt-1 max-w-3xl text-sm text-gray-600">
      Changes apply to purchases and renewals made from now on. A business that has already paid keeps the price, limits and features it bought until that period ends.
      {!canChange && " Your role can view these settings but not change them."}
    </p>

    <section className="mt-5 rounded-xl border border-gray-200 bg-white p-4 md:p-5" aria-label="Plans">
      <h2 className="text-lg font-bold">Plans</h2>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[820px] border-separate border-spacing-y-2 text-sm">
          <thead><tr className="text-left text-xs font-semibold text-gray-600">
            <th className="pr-3">Plan name</th><th className="pr-3">Monthly price (₦)</th><th className="pr-3">Branches</th><th className="pr-3">Staff</th>
            {PLAN_FEATURES.map(feature => <th key={feature.key} className="px-2 text-center">{feature.label}</th>)}
          </tr></thead>
          <tbody>{draft.tiers.map(tier => <tr key={tier.code}>
            <td className="pr-3"><input aria-label={tier.code + " plan name"} className={inputClass} value={tier.name} maxLength={40} disabled={!canChange || busy}
              onChange={event => setTier(tier.code, { name: event.target.value })}/></td>
            <td className="pr-3">{tier.code === "free" ? <span className="text-gray-600">Free</span> :
              <input aria-label={tier.code + " monthly price in naira"} className={inputClass} inputMode="numeric" value={tier.price} disabled={!canChange || busy}
                onChange={event => setTier(tier.code, { price: event.target.value })}/>}</td>
            <td className="pr-3"><input aria-label={tier.code + " branches"} className={inputClass} inputMode="numeric" value={tier.branches} disabled={!canChange || busy}
              onChange={event => setTier(tier.code, { branches: event.target.value })}/></td>
            <td className="pr-3"><input aria-label={tier.code + " staff"} className={inputClass} inputMode="numeric" value={tier.staff} disabled={!canChange || busy}
              onChange={event => setTier(tier.code, { staff: event.target.value })}/>
              <span className="mt-0.5 block text-[11px] text-gray-500">{saved.tiers.find(item => item.code === tier.code)?.ownerIncluded ? "owner counts" : "plus the owner"}</span></td>
            {PLAN_FEATURES.map(feature => <td key={feature.key} className="px-2 text-center align-top">
              <input type="checkbox" aria-label={tier.code + " includes " + feature.label} className="mt-2.5 h-4 w-4 accent-emerald-800" checked={tier.features[feature.key]} disabled={!canChange || busy}
                onChange={event => setTier(tier.code, { features: { ...tier.features, [feature.key]: event.target.checked } })}/>
            </td>)}
          </tr>)}</tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-gray-500">Each paid plan must cost more than the one above it, because moving to a costlier plan is treated as an upgrade.</p>
    </section>

    <section className="mt-4 rounded-xl border border-gray-200 bg-white p-4 md:p-5" aria-label="Period discounts">
      <h2 className="text-lg font-bold">Period discounts</h2>
      <div className="mt-3 grid max-w-md grid-cols-2 gap-4">
        <label className="text-sm font-semibold">Quarterly (% off)
          <input aria-label="Quarterly discount percent" className={inputClass + " mt-1 font-normal"} inputMode="numeric" value={draft.quarterly} disabled={!canChange || busy} onChange={event => setDiscount("quarterly", event.target.value)}/></label>
        <label className="text-sm font-semibold">Annual (% off)
          <input aria-label="Annual discount percent" className={inputClass + " mt-1 font-normal"} inputMode="numeric" value={draft.annual} disabled={!canChange || busy} onChange={event => setDiscount("annual", event.target.value)}/></label>
      </div>
    </section>

    <section className="mt-4 rounded-xl border border-gray-200 bg-white p-4 md:p-5" aria-label="Resulting prices">
      <h2 className="text-lg font-bold">What businesses will pay</h2>
      {!values || "problem" in values ? <p className="mt-3 text-sm text-amber-800">{values && "problem" in values ? values.problem : ""}</p> :
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm" data-testid="price-preview">
            <thead><tr className="text-left text-xs font-semibold text-gray-600"><th className="py-1 pr-3">Plan</th>
              {periods.map(period => <th key={period.label} className="py-1 pr-3">{period.label} · {period.days} days</th>)}</tr></thead>
            <tbody>{values.tiers.filter(tier => tier.code !== "free").map(tier => {
              const old = saved.tiers.find(item => item.code === tier.code)!;
              return <tr key={tier.code} className="border-t border-gray-100">
                <td className="py-2 pr-3 font-semibold">{tier.name}</td>
                {periods.map(period => {
                  const now = planPriceKobo(tier.monthlyKobo, period.months, period.discount(values));
                  const was = planPriceKobo(old.monthlyKobo, period.months, period.discount(before!));
                  return <td key={period.label} className="py-2 pr-3">
                    <span className={now !== was ? "font-bold text-emerald-800" : ""}>{naira(now)}</span>
                    {now !== was && <span className="ml-2 text-xs text-gray-500 line-through">{naira(was)}</span>}
                  </td>;
                })}
              </tr>;
            })}</tbody>
          </table>
        </div>}
    </section>

    {canChange && <section className="mt-4 rounded-xl border border-gray-200 bg-white p-4 md:p-5" aria-label="Save">
      <label className="block text-sm font-semibold" htmlFor="plan-reason">Reason for this change</label>
      <textarea id="plan-reason" value={reason} onChange={event => setReason(event.target.value)} maxLength={500} rows={2} disabled={busy}
        placeholder="For example: January price review" className="mt-2 w-full rounded-lg border border-gray-300 p-3 text-sm"/>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void save()} disabled={busy || !changed}
          className="rounded-lg bg-emerald-800 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Save changes"}</button>
        <button type="button" onClick={() => { setDraft(toDraft(saved)); setError(""); setDone(null); }} disabled={busy || !changed}
          className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-semibold text-gray-700 disabled:opacity-50">Discard</button>
        {!changed && !done && <span className="text-xs text-gray-500">Nothing changed yet.</span>}
      </div>
    </section>}

    {error && <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}
    {done && <div role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
      <p className="font-semibold">Saved. New purchases and renewals now use these settings.</p>
      <ul className="mt-2 list-disc pl-5">{done.map(line => <li key={line}>{line}</li>)}</ul>
    </div>}
  </>;
}
