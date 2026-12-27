"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Menu } from "lucide-react";
import KassaSidebar from "@/components/KassaSidebar";
import { formatNaira } from "@/lib/inventory-client";
import { cancelSale, getSale, refundSale, reviewOfflineSale, saleStatusLabel, type SavedSale } from "@/lib/sales-client";
import { hasBusinessAccess, loadAccess } from "@/lib/kassa-permissions";

export default function TransactionDetailsPage() {
  const params = useParams<{ id: string }>();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sale, setSale] = useState<SavedSale | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // Buttons are shown by role for convenience only; the API enforces every rule.
  const [access, setAccess] = useState({ sales: false, refunds: false, owner: false });
  const [reviewNote, setReviewNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [refunding, setRefunding] = useState(false);
  const [refundReason, setRefundReason] = useState("");
  const [restock, setRestock] = useState(true);

  useEffect(() => {
    let active = true;
    getSale(params.id).then(async (result) => {
      if (!active) return;
      setSale(result); setError("");
      const business = (await loadAccess().catch(() => [])).find((item) => item.id === result.businessId);
      if (active) setAccess({
        sales: hasBusinessAccess(business, "Manage sales"),
        refunds: hasBusinessAccess(business, "Refund sales"),
        owner: hasBusinessAccess(business, "Owner"),
      });
    }).catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : "Unable to load transaction.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [params.id]);

  async function cancelPending() {
    if (!sale || busy) return;
    if (!window.confirm("Cancel this unpaid sale? It cannot be reopened.")) return;
    setBusy(true); setError(""); setNotice("");
    try {
      setSale(await cancelSale(sale.id));
      setNotice("Sale cancelled. Stock was not affected because nothing had been deducted.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to cancel this sale.");
    } finally { setBusy(false); }
  }

  async function decideReview(decision: "APPROVE" | "REJECT") {
    if (!sale || busy) return;
    if (!window.confirm(decision === "APPROVE"
      ? "Approve this sale at " + formatNaira(sale.total) + "? It will count as revenue and stock will be deducted."
      : "Reject this sale? It will be cancelled and cannot be approved later.")) return;
    setBusy(true); setError(""); setNotice("");
    try {
      setSale(await reviewOfflineSale(sale.id, decision, reviewNote));
      setReviewNote("");
      setNotice(decision === "APPROVE"
        ? "Sale approved at the price collected. It now counts as revenue and stock was deducted."
        : "Sale rejected. It is cancelled, counts as no revenue and no stock moved.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save this decision.");
    } finally { setBusy(false); }
  }

  async function submitRefund() {
    if (!sale || busy) return;
    if (!refundReason.trim()) { setError("Enter the reason for this refund."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      setSale(await refundSale(sale.id, refundReason, restock));
      setRefunding(false); setRefundReason("");
      setNotice(restock
        ? "Refund recorded and the items were returned to stock. Return the money to the customer."
        : "Refund recorded. Stock was left unchanged. Return the money to the customer.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to record this refund.");
    } finally { setBusy(false); }
  }

  return (
    <div className="min-h-screen bg-[#F5F6F8]">
      <KassaSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <main className="min-h-screen lg:ml-[198px]">
        <header className="flex min-h-[80px] items-center gap-3 border-b border-[#E5E7EB] bg-white px-4 py-4 sm:px-6 lg:px-8">
          <button type="button" aria-label="Open menu" onClick={() => setSidebarOpen(true)}
            className="rounded-md p-2 lg:hidden"><Menu size={21} /></button>
          <h1 className="text-xl font-bold text-[#182033]">Transaction details</h1>
        </header>
        <div className="mx-auto max-w-4xl space-y-6 px-4 pb-8 pt-6 sm:px-6 sm:pt-8 lg:px-8 lg:pb-10 lg:pt-12">
          <Link href="/transactions" className="text-sm font-medium text-emerald-700">← Back to transactions</Link>
          {loading && <p role="status" className="text-sm text-gray-500">Loading transaction...</p>}
          {error && <p role="alert" className="rounded-lg border border-red-200 bg-white p-4 text-sm text-red-700">{error}</p>}
          {notice && <p role="status" className="rounded-lg border border-emerald-100 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}
          {sale && (
            <>
              <section className="rounded-xl border border-gray-200 bg-white p-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-xs font-medium uppercase text-gray-500">Sale reference</p>
                    <h2 className="mt-1 break-all text-lg font-semibold text-gray-900">{sale.reference}</h2>
                    <p className="mt-1 text-xs text-gray-500">{new Date(sale.createdAt).toLocaleString("en-NG")}</p>
                    {sale.payments.some((payment) => payment.provider === "PAYSTACK_TEST") && (
                      <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs font-semibold text-amber-900">
                        Non-live payment · No funds received
                      </p>
                    )}
                  </div>
                  <span className={sale.status === "PAID"
                    ? "rounded-full bg-emerald-50 px-3 py-1 text-sm font-medium text-emerald-700"
                    : "rounded-full bg-amber-50 px-3 py-1 text-sm font-medium text-amber-700"}>
                    {saleStatusLabel(sale.status)}
                  </span>
                </div>
                <div className="mt-6 grid grid-cols-2 gap-4 border-t border-gray-100 pt-5 text-sm">
                  <span className="text-gray-500">Customer</span><span className="text-right font-medium">{sale.customer}</span>
                  <span className="text-gray-500">Cashier</span><span className="text-right font-medium">{sale.cashier}</span>
                  <span className="text-gray-500">Payment channel</span><span className="text-right font-medium">{sale.payments[0]?.channel.replaceAll("_", " ") ?? "None"}</span>
                  <span className="text-gray-500">Payment status</span><span className="text-right font-medium">{sale.payments[0]?.status ?? "None"}</span>
                  {sale.payments[0]?.providerReference && (
                    <>
                      <span className="text-gray-500">Paystack reference</span>
                      <span className="break-all text-right font-medium">{sale.payments[0].providerReference}</span>
                    </>
                  )}
                  <span className="text-gray-500">Total</span><span className="text-right text-lg font-bold text-emerald-700">{formatNaira(sale.total)}</span>
                </div>
              </section>
              {sale.status === "NEEDS_REVIEW" && (
                <section className="rounded-xl border border-amber-300 bg-amber-50 p-6">
                  <h3 className="text-base font-semibold text-amber-900">Held for the owner&apos;s review</h3>
                  <p className="mt-2 text-sm leading-6 text-amber-900">
                    This sale was collected without internet and did not match the records when it was uploaded.
                    It is not counted as revenue and no stock has moved.
                  </p>
                  <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-amber-900">
                    {(sale.review?.reasons ?? []).map((reason, index) => <li key={index}>{reason.message}</li>)}
                  </ul>
                  {access.owner ? (
                    <>
                      <label className="mt-4 block text-sm font-medium text-gray-700">
                        Note (optional)
                        <input className="mt-2 w-full rounded-lg border border-gray-200 bg-white p-3 text-sm" maxLength={300}
                          value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} disabled={busy}
                          placeholder="For example: promo price agreed with the cashier"/>
                      </label>
                      <p className="mt-3 text-xs leading-5 text-gray-600">
                        Approving records {formatNaira(sale.total)}, the amount the cashier collected, and deducts the stock
                        that is on record. Rejecting cancels the sale. Either decision is final.
                      </p>
                      <div className="mt-4 flex flex-wrap gap-3">
                        <button type="button" disabled={busy} onClick={() => void decideReview("APPROVE")}
                          className="rounded-lg bg-emerald-800 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50">
                          {busy ? "Saving..." : "Approve at " + formatNaira(sale.total)}
                        </button>
                        <button type="button" disabled={busy} onClick={() => void decideReview("REJECT")}
                          className="rounded-lg border border-red-300 bg-white px-5 py-3 text-sm font-semibold text-red-700 disabled:opacity-50">
                          Reject sale
                        </button>
                      </div>
                    </>
                  ) : (
                    <p className="mt-4 text-sm font-medium text-amber-900">Only the business owner can approve or reject it.</p>
                  )}
                </section>
              )}
              <section className="rounded-xl border border-gray-200 bg-white p-6">
                <h3 className="mb-4 text-base font-semibold text-gray-900">Sale items</h3>
                <div className="w-full overflow-x-auto">
                <table className="w-full min-w-[370px] text-sm">
                  <thead><tr className="border-b border-gray-100 text-left text-xs uppercase text-gray-500">
                    <th className="pb-3">Product</th><th className="pb-3 text-center">Quantity</th><th className="pb-3 text-right">Line total</th>
                  </tr></thead>
                  <tbody>{sale.items.map((item) => (
                    <tr key={item.id} className="border-b border-gray-50">
                      <td className="py-3">{item.name}</td>
                      <td className="py-3 text-center">{item.quantity}</td>
                      <td className="py-3 text-right">{formatNaira(item.lineTotal)}</td>
                    </tr>
                  ))}</tbody>
                </table>
                </div>
                <div className="mt-5 flex items-center justify-between border-t border-gray-100 pt-4 font-semibold">
                  <span>Total</span><span className="text-lg text-emerald-700">{formatNaira(sale.total)}</span>
                </div>
              </section>
              {sale.status !== "DRAFT" && sale.status !== "NEEDS_REVIEW" && <Link href={"/transactions/" + encodeURIComponent(sale.id) + "/dispute"} className="mr-3 inline-flex rounded-lg border border-emerald-800 px-5 py-3 text-sm font-semibold text-emerald-800">Report an issue</Link>}
              {sale.status === "PAID" ? (
                <Link href={"/sales/receipt?saleId=" + encodeURIComponent(sale.id)}
                  className="inline-flex rounded-lg bg-emerald-800 px-5 py-3 text-sm font-semibold text-white">
                  View verified receipt
                </Link>
              ) : sale.status === "PENDING_PAYMENT" || sale.status === "DRAFT" ? (
                <Link href={"/sales/payment?saleId=" + encodeURIComponent(sale.id)}
                  className="inline-flex rounded-lg bg-emerald-800 px-5 py-3 text-sm font-semibold text-white">
                  View payment status
                </Link>
              ) : null}
              {sale.status === "PENDING_PAYMENT" && access.sales && (
                <button type="button" disabled={busy} onClick={() => void cancelPending()}
                  className="ml-3 inline-flex rounded-lg border border-red-300 px-5 py-3 text-sm font-semibold text-red-700 disabled:opacity-50">
                  Cancel sale
                </button>
              )}
              {sale.status === "PAID" && access.refunds && !refunding &&
                !sale.payments.some((payment) => payment.provider === "PAYSTACK_TEST") && (
                <button type="button" disabled={busy} onClick={() => { setRefunding(true); setNotice(""); }}
                  className="ml-3 inline-flex rounded-lg border border-red-300 px-5 py-3 text-sm font-semibold text-red-700 disabled:opacity-50">
                  Refund sale
                </button>
              )}
              {sale.status === "PAID" && refunding && (
                <section className="rounded-xl border border-red-200 bg-white p-6">
                  <h3 className="text-base font-semibold text-gray-900">Refund {formatNaira(sale.total)}</h3>
                  <p className="mt-2 text-sm leading-6 text-gray-600">
                    This records a full refund and removes the sale from your revenue. KASSA does not move money:
                    return the payment to the customer yourself. A refund cannot be undone.
                  </p>
                  <label className="mt-4 block text-sm font-medium text-gray-700">
                    Reason
                    <input className="mt-2 w-full rounded-lg border border-gray-200 p-3 text-sm" maxLength={300}
                      value={refundReason} onChange={(e) => setRefundReason(e.target.value)} disabled={busy}
                      placeholder="For example: wrong item sold"/>
                  </label>
                  <label className="mt-4 flex items-start gap-2 text-sm text-gray-700">
                    <input type="checkbox" className="mt-1" checked={restock} disabled={busy}
                      onChange={(e) => setRestock(e.target.checked)}/>
                    <span>Return the items to stock. Untick this if the goods are damaged or were not returned.</span>
                  </label>
                  <div className="mt-5 flex gap-3">
                    <button type="button" disabled={busy} onClick={() => void submitRefund()}
                      className="rounded-lg bg-red-700 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50">
                      {busy ? "Recording..." : "Record refund"}
                    </button>
                    <button type="button" disabled={busy} onClick={() => setRefunding(false)}
                      className="rounded-lg border border-gray-200 px-5 py-3 text-sm">Keep sale</button>
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
