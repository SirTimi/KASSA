"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { adminBusiness, grantAdminPlan, naira, PLAN_FEATURES, type AdminBusiness } from "@/lib/admin-client";

const day = (iso: string | null) => iso ? new Date(iso).toLocaleDateString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short", year: "numeric" }) : "";
const statusNames: Record<string, string> = { SUCCEEDED: "Paid", PENDING: "Awaiting payment", FAILED: "Failed", SUPERSEDED: "Replaced", EXPIRED: "Expired" };

export default function AdminBusinessPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const [business, setBusiness] = useState<AdminBusiness | null>(null);
  const [error, setError] = useState("");
  const [tier, setTier] = useState("");
  const [days, setDays] = useState("30");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [grantError, setGrantError] = useState("");
  const [done, setDone] = useState("");

  const load = useCallback(() => adminBusiness(businessId).then(result => { setBusiness(result); setError(""); return result; })
    .catch(cause => { setError(cause instanceof Error ? cause.message : "Could not load this business."); return null; }), [businessId]);
  useEffect(() => {
    let current = true;
    void load().then(result => {
      // Start on the plan the business already has, since that is the one that can be extended.
      if (current && result) setTier(result.grantTiers.some(item => item.code === result.entitlement.tier) ? result.entitlement.tier : result.grantTiers[0]?.code ?? "");
    });
    return () => { current = false; };
  }, [load]);

  const grant = async () => {
    if (busy || !business) return;
    setGrantError(""); setDone("");
    const count = /^\d{1,3}$/.test(days.trim()) ? Number(days.trim()) : 0;
    if (count < 1 || count > business.maxGrantDays) { setGrantError("Enter the number of days, from 1 to " + business.maxGrantDays + "."); return; }
    if (reason.trim().length < 5) { setGrantError("Give a reason for this grant. It is kept in the admin log."); return; }
    setBusy(true);
    try {
      const result = await grantAdminPlan(business.id, { tier, days: count, reason: reason.trim() });
      setDone(result.summary + "."); setReason("");
      await load();
    } catch (cause) { setGrantError(cause instanceof Error ? cause.message : "The plan could not be granted."); }
    finally { setBusy(false); }
  };

  if (!business) return <>
    <p className="text-sm"><Link className="font-semibold text-emerald-800" href="/admin/businesses">← Businesses</Link></p>
    {error ? <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>
      : <p role="status" className="mt-4 text-sm text-gray-500">Loading…</p>}
  </>;

  const plan = business.entitlement;
  const onPaidPlan = plan.tier !== "free";
  return <>
    <p className="text-sm"><Link className="font-semibold text-emerald-800" href="/admin/businesses">← Businesses</Link></p>
    <h1 className="mt-2 break-words text-2xl font-bold">{business.name}</h1>
    <p className="mt-1 text-sm text-gray-600">{business.type ? business.type + " · " : ""}Joined {day(business.createdAt)} · {business.branches} {business.branches === 1 ? "branch" : "branches"} · {business.people} {business.people === 1 ? "person" : "people"} including the owner</p>
    {error && <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}

    <div className="mt-5 grid gap-4 md:grid-cols-2">
      <section className="rounded-xl border border-gray-200 bg-white p-5" aria-label="Owner">
        <h2 className="text-lg font-bold">Owner</h2>
        {business.owner ? <>
          <p className="mt-2 text-sm font-semibold">{business.owner.fullName}</p>
          <p className="break-all text-sm text-gray-700">{business.owner.email}</p>
          <p className="mt-1 text-xs text-gray-500">{business.owner.emailVerified ? "Email verified" : "Email not verified"}</p>
        </> : <p className="mt-2 text-sm text-gray-500">This business has no owner account.</p>}
      </section>
      <section className="rounded-xl border border-gray-200 bg-white p-5" aria-label="Current plan" data-testid="current-plan">
        <h2 className="text-lg font-bold">Current plan</h2>
        <p className="mt-2 text-sm font-semibold">{business.planName}{onPaidPlan && plan.expiresAt ? " · until " + day(plan.expiresAt) : ""}</p>
        {business.coveredUntil && day(business.coveredUntil) !== day(plan.expiresAt) && <p className="mt-1 text-sm text-gray-700">More time is queued after that: covered until {day(business.coveredUntil)}.</p>}
        <p className="mt-1 text-sm text-gray-700">{plan.maxBranches} {plan.maxBranches === 1 ? "branch" : "branches"} · {plan.maxStaff} staff{plan.ownerIncluded ? " including the owner" : " plus the owner"}</p>
        <p className="mt-1 text-xs text-gray-500">{PLAN_FEATURES.filter(feature => plan.features[feature.key]).map(feature => feature.label).join(" · ") || "No paid features"}</p>
      </section>
    </div>

    {business.canGrant && <section className="mt-4 rounded-xl border border-gray-200 bg-white p-5" aria-label="Grant a plan">
      <h2 className="text-lg font-bold">Grant or extend a plan</h2>
      <p className="mt-1 max-w-3xl text-sm text-gray-600">Gives this business a plan without a payment. If it is already on the plan you choose, the days are added after its current period ends. A different plan cannot be granted while one is running.</p>
      <div className="mt-3 grid max-w-xl grid-cols-2 gap-4">
        <label className="text-sm font-semibold">Plan
          <select aria-label="Plan to grant" value={tier} onChange={event => setTier(event.target.value)} disabled={busy} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-sm font-normal">
            {business.grantTiers.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
          </select></label>
        <label className="text-sm font-semibold">Days
          <input aria-label="Days to grant" inputMode="numeric" value={days} onChange={event => setDays(event.target.value)} disabled={busy} className="mt-1 w-full rounded-lg border border-gray-300 px-2.5 py-2 text-sm font-normal"/></label>
      </div>
      <label className="mt-3 block text-sm font-semibold" htmlFor="grant-reason">Reason</label>
      <textarea id="grant-reason" value={reason} onChange={event => setReason(event.target.value)} maxLength={500} rows={2} disabled={busy}
        placeholder="For example: paid by bank transfer, receipt seen" className="mt-1 w-full max-w-xl rounded-lg border border-gray-300 p-3 text-sm"/>
      <div className="mt-3"><button type="button" onClick={() => void grant()} disabled={busy || !tier}
        className="rounded-lg bg-emerald-800 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Grant plan"}</button></div>
      {grantError && <div role="alert" className="mt-3 max-w-xl rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{grantError}</div>}
      {done && <div role="status" className="mt-3 max-w-xl rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{done}</div>}
    </section>}

    <section className="mt-4 rounded-xl border border-gray-200 bg-white" aria-label="Subscription payments">
      <h2 className="p-5 pb-2 text-lg font-bold">Subscription payments</h2>
      {!business.payments.length ? <p className="p-5 pt-2 text-sm text-gray-500">None yet.</p> :
        <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-sm" data-testid="payments">
          <thead><tr className="border-b border-gray-200 text-left text-xs font-semibold text-gray-600">
            <th className="p-3 pl-5">Plan</th><th className="p-3">Amount</th><th className="p-3">Status</th><th className="p-3">Period</th><th className="p-3">Created</th>
          </tr></thead>
          <tbody>{business.payments.map(payment => <tr key={payment.id} className="border-b border-gray-100 last:border-0">
            <td className="p-3 pl-5">{payment.planName}</td>
            <td className="p-3">{payment.grantedByAdmin ? "No charge" : naira(payment.amountKobo)}</td>
            <td className="p-3">{payment.grantedByAdmin ? "Granted" : statusNames[payment.status] ?? payment.status}</td>
            <td className="p-3 whitespace-nowrap">{payment.periodEnd ? day(payment.periodStart) + " to " + day(payment.periodEnd) : ""}</td>
            <td className="p-3 whitespace-nowrap">{day(payment.createdAt)}</td>
          </tr>)}</tbody>
        </table></div>}
      <p className="p-5 pt-3 text-xs text-gray-500">Latest 20.</p>
    </section>
  </>;
}
