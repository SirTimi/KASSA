"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { adminPayments, naira, recheckAdminPayment, type AdminPaymentList } from "@/lib/admin-client";

const when = (iso: string | null) => iso ? new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
const filters = [
  { value: "", label: "All" }, { value: "PENDING", label: "Awaiting payment" }, { value: "SUCCEEDED", label: "Paid" },
  { value: "FAILED", label: "Failed" }, { value: "SUPERSEDED", label: "Replaced" }, { value: "GRANTED", label: "Granted" },
];
const statusLook: Record<string, { label: string; className: string }> = {
  SUCCEEDED: { label: "Paid", className: "bg-emerald-50 text-emerald-800" },
  PENDING: { label: "Awaiting payment", className: "bg-amber-50 text-amber-800" },
  FAILED: { label: "Failed", className: "bg-red-50 text-red-800" },
  SUPERSEDED: { label: "Replaced", className: "bg-gray-100 text-gray-700" },
};

export default function AdminPayments() {
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState<{ status: string; search: string; page: number } | null>(null);
  const [list, setList] = useState<AdminPaymentList | null>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState("");
  const [result, setResult] = useState<{ id: string; message: string; changed: boolean } | null>(null);

  // The dashboard links here with ?status=PENDING.
  useEffect(() => {
    const status = new URLSearchParams(window.location.search).get("status") ?? "";
    const timer = setTimeout(() => setQuery({ status: filters.some(item => item.value === status) ? status : "", search: "", page: 1 }), 0);
    return () => clearTimeout(timer);
  }, []);
  const load = useCallback((current: { status: string; search: string; page: number }) => adminPayments(current)
    .then(data => { setList(data); setError(""); }).catch(cause => { setError(cause instanceof Error ? cause.message : "Could not load payments."); }), []);
  useEffect(() => { if (query) void load(query); }, [query, load]);

  const recheck = async (id: string) => {
    if (checking || !query) return;
    setChecking(id); setResult(null); setError("");
    try { const outcome = await recheckAdminPayment(id); setResult({ id, message: outcome.message, changed: outcome.changed }); await load(query); }
    catch (cause) { setResult({ id, message: cause instanceof Error ? cause.message : "The payment could not be re-checked.", changed: false }); }
    finally { setChecking(""); }
  };

  const pages = list ? Math.max(1, Math.ceil(list.total / list.pageSize)) : 1;
  return <>
    <h1 className="text-2xl font-bold">Payments</h1>
    <p className="mt-1 max-w-3xl text-sm text-gray-600">Subscription payments to KASSA from every business. If a business says it paid but its plan did not start, find the payment and re-check it: KASSA asks Monnify again and starts the plan only if Monnify confirms the money.</p>
    <div className="mt-4 flex flex-wrap items-center gap-2">
      <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by status">
        {filters.map(item => <button key={item.value} type="button" aria-pressed={query?.status === item.value} onClick={() => setQuery({ status: item.value, search: query?.search ?? "", page: 1 })}
          className={"rounded-lg px-3 py-1.5 text-sm font-semibold " + (query?.status === item.value ? "bg-emerald-800 text-white" : "border border-gray-300 bg-white text-gray-700 hover:bg-gray-50")}>
          {item.label}{item.value === "PENDING" && list ? " (" + list.awaiting + ")" : ""}</button>)}
      </div>
      <form className="flex flex-1 gap-2 sm:max-w-md" role="search" onSubmit={event => { event.preventDefault(); setQuery({ status: query?.status ?? "", search: typed, page: 1 }); }}>
        <input aria-label="Search by business name or payment reference" value={typed} onChange={event => setTyped(event.target.value)} maxLength={80}
          placeholder="Business name or reference" className="w-full rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm"/>
        <button type="submit" className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-semibold text-gray-700">Search</button>
      </form>
    </div>
    {error && <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}
    {result && <div role="status" data-testid="recheck-result" className={"mt-4 rounded-lg border p-4 text-sm " + (result.changed ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900")}>{result.message}</div>}
    <section className="mt-4 rounded-2xl border border-gray-200 bg-white" aria-label="Payments">
      {!list ? <p className="p-5 text-sm text-gray-500">Loading…</p> : !list.payments.length ? <p className="p-5 text-sm text-gray-500">No payments match.</p> :
        <div className="overflow-x-auto"><table className="w-full min-w-[860px] text-sm" data-testid="payments">
          <thead><tr className="border-b border-gray-200 text-left text-xs font-semibold text-gray-600">
            <th className="p-3 pl-5">Business</th><th className="p-3">Plan</th><th className="p-3">Amount</th><th className="p-3">Status</th><th className="p-3">Created</th><th className="p-3">Reference</th><th className="p-3 pr-5"></th>
          </tr></thead>
          <tbody>{list.payments.map(payment => {
            const look = payment.grantedByAdmin ? { label: "Granted", className: "bg-sky-50 text-sky-800" } : statusLook[payment.status] ?? { label: payment.status, className: "bg-gray-100 text-gray-700" };
            return <tr key={payment.id} className="border-b border-gray-100 last:border-0">
              <td className="p-3 pl-5 font-semibold"><Link className="text-emerald-800 underline-offset-2 hover:underline" href={"/admin/businesses/" + payment.business.id}>{payment.business.name}</Link></td>
              <td className="p-3">{payment.planName}</td>
              <td className="p-3 whitespace-nowrap tabular-nums">{payment.grantedByAdmin ? "No charge" : naira(payment.amountKobo)}</td>
              <td className="p-3"><span className={"whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold " + look.className}>{look.label}</span></td>
              <td className="p-3 whitespace-nowrap">{when(payment.createdAt)}</td>
              <td className="p-3 font-mono text-xs text-gray-600">{payment.reference}</td>
              <td className="p-3 pr-5 text-right">{list.canRecheck && payment.recheckable && <button type="button" disabled={!!checking} onClick={() => void recheck(payment.id)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-700 px-3 py-1.5 text-xs font-semibold text-emerald-800 disabled:opacity-50">
                <RefreshCw size={13} aria-hidden className={checking === payment.id ? "animate-spin" : ""}/>{checking === payment.id ? "Asking Monnify…" : "Re-check"}</button>}</td>
            </tr>;
          })}</tbody>
        </table></div>}
    </section>
    {list && <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-gray-600">
      <span>{list.total} {list.total === 1 ? "payment" : "payments"}{pages > 1 ? " · page " + list.page + " of " + pages : ""}</span>
      {pages > 1 && query && <>
        <button type="button" disabled={list.page <= 1} onClick={() => setQuery({ ...query, page: query.page - 1 })} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 font-semibold disabled:opacity-50">Previous</button>
        <button type="button" disabled={list.page >= pages} onClick={() => setQuery({ ...query, page: query.page + 1 })} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 font-semibold disabled:opacity-50">Next</button>
      </>}
    </div>}
  </>;
}
