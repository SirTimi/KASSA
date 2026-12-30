"use client";

import { useEffect, useState } from "react";
import { adminLog, type AdminLogEntry } from "@/lib/admin-client";

export default function AdminLog() {
  const [entries, setEntries] = useState<AdminLogEntry[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    adminLog().then(result => { if (current) setEntries(result); })
      .catch(cause => { if (current) setError(cause instanceof Error ? cause.message : "Could not load the admin log."); });
    return () => { current = false; };
  }, []);

  return <>
    <h1 className="text-2xl font-bold">Admin log</h1>
    <p className="mt-1 text-sm text-gray-600">Every change made from this panel: who made it, what changed and the reason given. Entries cannot be edited or removed here. Latest 100 shown.</p>
    {error && <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}
    <section className="mt-5 rounded-xl border border-gray-200 bg-white">
      {!entries ? <p className="p-5 text-sm text-gray-500">Loading…</p> : !entries.length ? <p className="p-5 text-sm text-gray-500">Nothing has been recorded yet.</p> :
        <ul className="divide-y divide-gray-100">
          {entries.map(entry => <li key={entry.id} className="p-4 text-sm">
            <p className="break-words font-semibold">{entry.summary}</p>
            {entry.reason && <p className="mt-1 break-words text-gray-700">Reason: {entry.reason}</p>}
            <p className="mt-1 text-xs text-gray-500">{entry.adminEmail} · {new Date(entry.createdAt).toLocaleString()} · {entry.action}</p>
          </li>)}
        </ul>}
    </section>
  </>;
}
