"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { adminBusinesses, type AdminBusinessList } from "@/lib/admin-client";

const day = (iso: string | null) => iso ? new Date(iso).toLocaleDateString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short", year: "numeric" }) : "";

export default function AdminBusinesses() {
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState({ search: "", page: 1 });
  const [list, setList] = useState<AdminBusinessList | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    adminBusinesses(query.search, query.page).then(result => { if (current) { setList(result); setError(""); } })
      .catch(cause => { if (current) setError(cause instanceof Error ? cause.message : "Could not load businesses."); });
    return () => { current = false; };
  }, [query]);

  const pages = list ? Math.max(1, Math.ceil(list.total / list.pageSize)) : 1;
  return <>
    <h1 className="text-2xl font-bold">Businesses</h1>
    <p className="mt-1 text-sm text-gray-600">Every business on KASSA, newest first. Open one to see its plan and subscription payments.</p>
    <form className="mt-4 flex max-w-xl gap-2" role="search" onSubmit={event => { event.preventDefault(); setQuery({ search: typed, page: 1 }); }}>
      <input aria-label="Search by business name or owner email" value={typed} onChange={event => setTyped(event.target.value)} maxLength={80}
        placeholder="Business name or owner email" className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"/>
      <button type="submit" className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white">Search</button>
      {query.search && <button type="button" onClick={() => { setTyped(""); setQuery({ search: "", page: 1 }); }} className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold text-gray-700">Clear</button>}
    </form>
    {error && <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}
    <section className="mt-4 rounded-xl border border-gray-200 bg-white" aria-label="Businesses">
      {!list ? <p className="p-5 text-sm text-gray-500">Loading…</p> : !list.businesses.length ? <p className="p-5 text-sm text-gray-500">{query.search ? "No business matches that search." : "No businesses yet."}</p> :
        <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm">
          <thead><tr className="border-b border-gray-200 text-left text-xs font-semibold text-gray-600">
            <th className="p-3">Business</th><th className="p-3">Owner</th><th className="p-3">Plan</th><th className="p-3">Branches</th><th className="p-3">People</th><th className="p-3">Joined</th>
          </tr></thead>
          <tbody>{list.businesses.map(business => <tr key={business.id} className="border-b border-gray-100 last:border-0">
            <td className="p-3 font-semibold"><Link className="text-emerald-800 underline-offset-2 hover:underline" href={"/admin/businesses/" + business.id}>{business.name}</Link></td>
            <td className="p-3">{business.owner ? <>{business.owner.fullName}<span className="block text-xs text-gray-500">{business.owner.email}</span></> : <span className="text-gray-500">No owner</span>}</td>
            <td className="p-3">{business.plan ? <>{business.plan.planName}<span className="block text-xs text-gray-500">until {day(business.plan.expiresAt)}</span></> : <span className="text-gray-500">Free</span>}</td>
            <td className="p-3">{business.branches}</td><td className="p-3">{business.people}</td><td className="p-3 whitespace-nowrap">{day(business.createdAt)}</td>
          </tr>)}</tbody>
        </table></div>}
    </section>
    {list && <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-gray-600">
      <span>{list.total} {list.total === 1 ? "business" : "businesses"}{pages > 1 ? " · page " + list.page + " of " + pages : ""}</span>
      {pages > 1 && <>
        <button type="button" disabled={list.page <= 1} onClick={() => setQuery(now => ({ ...now, page: now.page - 1 }))} className="rounded-lg border border-gray-300 px-3 py-1.5 font-semibold disabled:opacity-50">Previous</button>
        <button type="button" disabled={list.page >= pages} onClick={() => setQuery(now => ({ ...now, page: now.page + 1 }))} className="rounded-lg border border-gray-300 px-3 py-1.5 font-semibold disabled:opacity-50">Next</button>
      </>}
    </div>}
  </>;
}
