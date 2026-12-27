"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Menu } from "lucide-react";
import KassaSidebar from "@/components/KassaSidebar";
import { formatNaira, inventoryFetch } from "@/lib/inventory-client";
import { getSale, saleStatusLabel, type SavedSale } from "@/lib/sales-client";
import { kassaPost } from "@/lib/kassa-client";

const reasons = ["Incorrect amount", "Duplicate transaction", "Payment not received", "Wrong customer charged", "Other"];
type Dispute = { id: string; saleId: string; reason: string; description: string; createdAt: string };
type Result = { dispute: Dispute | null };

export default function DisputeTransactionPage() {
  const { id } = useParams<{ id: string }>();
  const [sale, setSale] = useState<SavedSale | null>(null);
  const [dispute, setDispute] = useState<Dispute | null>(null);
  const [reason, setReason] = useState("");
  const [description, setDescription] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endpoint = "/api/sales/" + encodeURIComponent(id) + "/dispute";
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      setLoading(true); setError(""); setSale(null); setDispute(null);
      Promise.all([getSale(id), inventoryFetch<Result>(endpoint)]).then(([transaction, result]) => {
        if (alive) { setSale(transaction); setDispute(result.dispute); }
      }).catch(cause => { if (alive) setError(cause instanceof Error ? cause.message : "Unable to load transaction."); })
        .finally(() => { if (alive) setLoading(false); });
    }, 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [id, endpoint]);
  async function submit() {
    if (!sale || dispute || busy || !reason || !description.trim()) return;
    setBusy(true); setError("");
    try {
      const result = await kassaPost<Result>(endpoint, { reason, description: description.trim() });
      if (!result.dispute) throw new Error("No case reference was returned. Refresh before trying again.");
      setDispute(result.dispute);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to submit dispute."); }
    finally { setBusy(false); }
  }
  return <div className="min-h-screen bg-gray-50">
    <KassaSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)}/>
    <main className="min-h-screen lg:ml-[198px]">
      <header className="flex min-h-[80px] items-center gap-3 border-b border-gray-200 bg-white px-4 py-4 sm:px-6 lg:px-8">
        <button type="button" aria-label="Open menu" onClick={() => setSidebarOpen(true)} className="rounded-md p-1.5 text-gray-600 lg:hidden"><Menu size={22}/></button>
        <h1 className="text-xl font-bold text-[#182033]">Dispute Transaction</h1>
      </header>
      <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6">
        <Link href={"/transactions/" + encodeURIComponent(id)} className="text-sm font-medium text-emerald-700">← Back to transaction</Link>
        {loading && <p role="status" className="text-sm text-gray-500">Loading transaction…</p>}
        {error && <p role="alert" className="rounded-lg border border-red-200 bg-white p-4 text-sm text-red-700">{error}</p>}
        {sale && <>
          <section className="rounded-xl border border-gray-200 bg-white p-5">
            <h2 className="mb-4 font-semibold text-gray-900">Transaction summary</h2>
            <div className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
              {[[ "Reference", sale.reference ], ["Customer", sale.customer ?? "Walk-in customer"], ["Amount", formatNaira(sale.total)], ["Payment", (sale.payments[0]?.channel.replaceAll("_", " ") ?? "None") + " · " + saleStatusLabel(sale.status)]].map(([label, value]) => <div key={label}><p className="text-xs text-gray-500">{label}</p><p className="break-all font-medium">{value}</p></div>)}
            </div>
          </section>
          {dispute ? <section className="rounded-xl border border-gray-200 bg-white p-6">
            <p role="status" className="font-semibold text-emerald-800">Dispute submitted to KASSA Support</p>
            <p className="mt-2 break-all text-sm text-gray-600">Case reference: {dispute.id}</p>
            <p className="mt-2 text-sm text-gray-600">Submitted {new Date(dispute.createdAt).toLocaleString("en-NG")}</p>
            <p className="mt-4 font-medium">{dispute.reason}</p><p className="mt-2 whitespace-pre-wrap break-words text-sm text-gray-700">{dispute.description}</p>
            <Link href="/support" className="mt-5 inline-flex rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-medium text-white">Follow up with support</Link>
          </section> : <form className="space-y-5 rounded-xl border border-gray-200 bg-white p-6" onSubmit={e => { e.preventDefault(); void submit(); }}>
            <h2 className="font-semibold">What is the issue?</h2>
            <label className="block text-sm font-medium">Reason<select required className="mt-1 w-full rounded-lg border border-gray-200 p-3" value={reason} onChange={e => setReason(e.target.value)}><option value="">Select a reason</option>{reasons.map(r => <option key={r}>{r}</option>)}</select></label>
            <label className="block text-sm font-medium">Describe the issue<textarea required maxLength={700} rows={5} className="mt-1 w-full rounded-lg border border-gray-200 p-3" value={description} onChange={e => setDescription(e.target.value)} placeholder="Explain what happened, including any relevant payment or receipt reference."/></label>
            <p className="text-xs text-gray-500">{description.length}/700. Do not include card details, PINs or passwords. A dispute does not initiate a refund or change transaction records.</p>
            <button type="submit" disabled={busy || sale.status === "DRAFT" || !reason || !description.trim()} className="rounded-lg bg-emerald-800 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Submitting…" : "Submit dispute"}</button>
          </form>}
        </>}
      </div>
    </main>
  </div>;
}
