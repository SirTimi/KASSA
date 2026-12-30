"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { adminLog, adminMe, adminPlans, naira, type AdminLogEntry, type AdminMe, type AdminPlans } from "@/lib/admin-client";

export default function AdminOverview() {
  const [me, setMe] = useState<AdminMe | null>(null);
  const [plans, setPlans] = useState<AdminPlans | null>(null);
  const [log, setLog] = useState<AdminLogEntry[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    Promise.all([adminMe(), adminPlans(), adminLog()]).then(([who, planData, entries]) => {
      if (current) { setMe(who); setPlans(planData); setLog(entries); }
    }).catch(cause => { if (current) setError(cause instanceof Error ? cause.message : "Could not load the overview."); });
    return () => { current = false; };
  }, []);

  return <>
    <h1 className="text-2xl font-bold">Overview</h1>
    {error && <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}
    <div className="mt-5 grid gap-4 md:grid-cols-2">
      <section className="rounded-xl border border-gray-200 bg-white p-5">
        <h2 className="text-lg font-bold">Plans on sale</h2>
        {!plans ? <p className="mt-3 text-sm text-gray-500">Loading…</p> : <>
          <ul className="mt-3 divide-y divide-gray-100 text-sm">
            {plans.tiers.map(tier => <li key={tier.code} className="flex justify-between gap-3 py-2">
              <span className="font-semibold">{tier.name}</span>
              <span className="text-gray-700">{tier.monthlyKobo ? naira(tier.monthlyKobo) + " a month" : "Free"} · {tier.maxBranches} {tier.maxBranches === 1 ? "branch" : "branches"} · {tier.maxStaff} staff</span>
            </li>)}
          </ul>
          <p className="mt-3 text-xs text-gray-600">Quarterly {plans.quarterlyDiscountPercent}% off · Annual {plans.annualDiscountPercent}% off</p>
          <Link href="/admin/plans" className="mt-4 inline-block rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white">{me?.canChangePlans ? "Change plans & pricing" : "View plans & pricing"}</Link>
        </>}
      </section>
      <section className="rounded-xl border border-gray-200 bg-white p-5">
        <h2 className="text-lg font-bold">Latest admin actions</h2>
        {!log ? <p className="mt-3 text-sm text-gray-500">Loading…</p> : !log.length ? <p className="mt-3 text-sm text-gray-500">Nothing has been recorded yet.</p> :
          <ul className="mt-3 space-y-3 text-sm">
            {log.slice(0, 5).map(entry => <li key={entry.id}>
              <p className="break-words">{entry.summary}</p>
              <p className="text-xs text-gray-500">{entry.adminEmail} · {new Date(entry.createdAt).toLocaleString()}</p>
            </li>)}
          </ul>}
        <Link href="/admin/log" className="mt-4 inline-block rounded-lg border border-emerald-700 px-4 py-2 text-sm font-semibold text-emerald-800">Open the admin log</Link>
      </section>
    </div>
  </>;
}
