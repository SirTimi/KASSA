"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { adminUsers, setUserSuspended, type AdminUser, type AdminUserList } from "@/lib/admin-client";

const day = (iso: string | null) => iso ? new Date(iso).toLocaleDateString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short", year: "numeric" }) : "";

export default function AdminUsers() {
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState<{ search: string; suspended: boolean; page: number } | null>(null);
  const [list, setList] = useState<AdminUserList | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [acting, setActing] = useState<{ id: string; reason: string; confirm: boolean } | null>(null);
  const [actError, setActError] = useState("");
  const [busy, setBusy] = useState(false);

  // The dashboard links here with ?suspended=1.
  useEffect(() => {
    const suspended = new URLSearchParams(window.location.search).get("suspended") === "1";
    const timer = setTimeout(() => setQuery({ search: "", suspended, page: 1 }), 0);
    return () => clearTimeout(timer);
  }, []);
  const load = useCallback((current: { search: string; suspended: boolean; page: number }) => adminUsers(current)
    .then(data => { setList(data); setError(""); }).catch(cause => { setError(cause instanceof Error ? cause.message : "Could not load accounts."); }), []);
  useEffect(() => { if (query) void load(query); }, [query, load]);

  const act = async (user: AdminUser) => {
    if (busy || !acting || !query) return;
    if (acting.reason.trim().length < 5) { setActError("Give a reason. It is kept in the admin log."); return; }
    const suspend = !user.suspendedAt;
    // Suspending signs the person out at once, so it asks a second time.
    if (suspend && !acting.confirm) { setActError(""); setActing({ ...acting, confirm: true }); return; }
    setBusy(true); setActError(""); setDone("");
    try { const result = await setUserSuspended(user.id, suspend, acting.reason.trim()); setDone(result.summary + "."); setActing(null); await load(query); }
    catch (cause) { setActError(cause instanceof Error ? cause.message : "The change could not be saved."); }
    finally { setBusy(false); }
  };

  const pages = list ? Math.max(1, Math.ceil(list.total / list.pageSize)) : 1;
  return <>
    <h1 className="text-2xl font-bold">Accounts</h1>
    <p className="mt-1 max-w-3xl text-sm text-gray-600">Everyone with a KASSA sign-in. Suspending an account signs the person out everywhere at once and stops them signing in. Their business and its records are not touched, and other staff carry on.</p>
    <div className="mt-4 flex flex-wrap items-center gap-2">
      <form className="flex flex-1 gap-2 sm:max-w-md" role="search" onSubmit={event => { event.preventDefault(); setQuery({ search: typed, suspended: query?.suspended ?? false, page: 1 }); }}>
        <input aria-label="Search by name or email" value={typed} onChange={event => setTyped(event.target.value)} maxLength={80} placeholder="Name or email" className="w-full rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm"/>
        <button type="submit" className="rounded-lg bg-emerald-800 px-4 py-1.5 text-sm font-semibold text-white">Search</button>
      </form>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-emerald-800" checked={query?.suspended ?? false}
        onChange={event => setQuery({ search: query?.search ?? "", suspended: event.target.checked, page: 1 })}/>Suspended only</label>
    </div>
    {error && <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}
    {done && <div role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">{done}</div>}
    <section className="mt-4 rounded-2xl border border-gray-200 bg-white" aria-label="Accounts">
      {!list ? <p className="p-5 text-sm text-gray-500">Loading…</p> : !list.users.length ? <p className="p-5 text-sm text-gray-500">No account matches.</p> :
        <ul className="divide-y divide-gray-100" data-testid="users">
          {list.users.map(user => <li key={user.id} className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold">{user.fullName}
                  {user.isYou && <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-xs font-semibold text-gray-600">You</span>}
                  {user.isAdmin && <span className="ml-2 rounded bg-emerald-50 px-1.5 py-0.5 text-xs font-semibold text-emerald-800">Administrator</span>}
                  {user.suspendedAt && <span className="ml-2 rounded bg-red-50 px-1.5 py-0.5 text-xs font-semibold text-red-800">Suspended</span>}
                </p>
                <p className="break-all text-sm text-gray-600">{user.email} · {user.emailVerified ? "verified" : "email not verified"} · joined {day(user.createdAt)}</p>
                <p className="mt-0.5 text-xs text-gray-500">{user.businesses.length ? user.businesses.map((business, i) => <span key={business.id}>{i > 0 && ", "}
                  <Link className="font-semibold text-emerald-800 hover:underline" href={"/admin/businesses/" + business.id}>{business.name}</Link> ({business.role})</span>) : "No business"}</p>
                {user.suspendedAt && <p className="mt-1 text-xs text-red-800">Suspended {day(user.suspendedAt)}: {user.suspendedReason}</p>}
              </div>
              {list.canSuspend && !user.isYou && !(user.isAdmin && !user.suspendedAt) && acting?.id !== user.id && <button type="button" disabled={busy}
                onClick={() => { setActError(""); setDone(""); setActing({ id: user.id, reason: "", confirm: false }); }} aria-label={(user.suspendedAt ? "Lift suspension of " : "Suspend ") + user.email}
                className={"rounded-lg border px-3 py-1.5 text-sm font-semibold disabled:opacity-50 " + (user.suspendedAt ? "border-emerald-700 text-emerald-800" : "border-red-300 text-red-800")}>{user.suspendedAt ? "Lift suspension" : "Suspend"}</button>}
            </div>
            {acting?.id === user.id && <div className="mt-3 rounded-lg bg-gray-50 p-3">
              <label className="block text-sm font-semibold">Reason
                <input aria-label="Reason" value={acting.reason} maxLength={500} disabled={busy} onChange={event => setActing({ ...acting, reason: event.target.value, confirm: false })}
                  placeholder={user.suspendedAt ? "For example: cleared after review" : "For example: fraud reported by Monnify"} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-sm font-normal"/></label>
              {acting.confirm && <p className="mt-2 text-sm font-semibold text-red-800">Suspend {user.email}? They are signed out everywhere now and cannot sign in until this is lifted.</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => void act(user)}
                  className={"rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 " + (user.suspendedAt ? "bg-emerald-800" : "bg-red-700")}>{user.suspendedAt ? "Lift suspension" : acting.confirm ? "Yes, suspend" : "Suspend account"}</button>
                <button type="button" disabled={busy} onClick={() => { setActing(null); setActError(""); }} className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 disabled:opacity-50">Cancel</button>
              </div>
              {actError && <div role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{actError}</div>}
            </div>}
          </li>)}
        </ul>}
    </section>
    {list && <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-gray-600">
      <span>{list.total} {list.total === 1 ? "account" : "accounts"}{pages > 1 ? " · page " + list.page + " of " + pages : ""}</span>
      {pages > 1 && query && <>
        <button type="button" disabled={list.page <= 1} onClick={() => setQuery({ ...query, page: query.page - 1 })} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 font-semibold disabled:opacity-50">Previous</button>
        <button type="button" disabled={list.page >= pages} onClick={() => setQuery({ ...query, page: query.page + 1 })} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 font-semibold disabled:opacity-50">Next</button>
      </>}
    </div>}
  </>;
}
