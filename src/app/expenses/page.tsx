"use client";

import { useEffect, useState } from "react";
import { Menu } from "lucide-react";
import KassaSidebar from "@/components/KassaSidebar";
import { formatNaira, getInventoryContext, inventoryFetch, type InventoryContext } from "@/lib/inventory-client";
import { kassaPost, kassaSend } from "@/lib/kassa-client";

const categories = ["Rent", "Utilities", "Salaries", "Transport", "Marketing", "Maintenance", "Office supplies", "Professional fees", "Other"];
const fieldClass = "mt-1 w-full rounded-lg border border-gray-200 bg-white p-2.5 text-sm";
const buttonClass = "rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50";
type Expense = { id: string; businessId: string; branchId: string; branchName: string; amount: string; category: string; description: string; spentAt: string; hasReceipt: boolean; receiptName: string | null };
type ExpenseResponse = {
  items: Expense[];
  summary: { allTime: string; thisMonth: string; count: number; monthCount: number; periodMonth: string; periodTotal: string; periodCount: number; previousPeriodTotal?: string; byCategoryForPeriod: { category: string; amount: string }[] };
  historyLimit: number;
};

function today() { return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }

function receiptUrl(context: InventoryContext, id: string) {
  return "/api/expenses/" + encodeURIComponent(id) + "/receipt?businessId=" + encodeURIComponent(context.businessId);
}

async function uploadReceipt(context: InventoryContext, id: string, file: File) {
  if (file.size > 2 * 1024 * 1024 || file.size < 1) throw new Error("Select a receipt up to 2 MB.");
  const body = new FormData();
  body.append("file", file);
  const response = await fetch(receiptUrl(context, id), { method: "POST", credentials: "same-origin", body });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(typeof result.message === "string" ? result.message : "Receipt upload failed.");
  }
}

export default function ExpensesPage() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [context, setContext] = useState<InventoryContext | null>(null);
  const [data, setData] = useState<ExpenseResponse | null>(null);
  const [month, setMonth] = useState(today().slice(0, 7));
  const [allBranches, setAllBranches] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ amount: "", category: "", description: "", spentAt: today() });
  const [file, setFile] = useState<File | null>(null);
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  // The expense being corrected, with its editable copy.
  const [editing, setEditing] = useState<{ id: string; amount: string; category: string; description: string; spentAt: string } | null>(null);
  useEffect(() => {
    const refresh = () => { setContext(null); setData(null); setShowForm(false); setReceiptId(null); setFile(null); setReceiptFile(null); setRevision(v => v + 1); };
    window.addEventListener("branchChanged", refresh);
    window.addEventListener("storage", refresh);
    return () => { window.removeEventListener("branchChanged", refresh); window.removeEventListener("storage", refresh); };
  }, []);
  useEffect(() => {
    let alive = true;
    async function load() {
      setLoading(true); setData(null); setError("");
      try {
        const scope = await getInventoryContext();
        if (scope.myRole !== "Owner") throw new Error("Only business owners can manage expenses.");
        const query = new URLSearchParams({ businessId: scope.businessId, month, ...(!allBranches ? { branchId: scope.branchId } : {}) });
        const result = await inventoryFetch<ExpenseResponse>("/api/expenses?" + query);
        if (alive) { setContext(scope); setData(result); }
      } catch (cause) { if (alive) { setContext(null); setError(cause instanceof Error ? cause.message : "Unable to load expenses."); } }
      finally { if (alive) setLoading(false); }
    }
    // Started just after the render so the resets above are not part of it.
    const timer = setTimeout(() => { if (alive) void load(); }, 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [revision, month, allBranches]);

  async function save() {
    if (!context || busy || loading) return;
    const amount = form.amount.trim();
    if (!/^(?:0|[1-9]\d{0,10})(?:\.\d{1,2})?$/.test(amount) || Number(amount) <= 0 || !form.category || !form.description.trim() || !form.spentAt) return setError("Enter a positive amount, category, description and date.");
    if (file && (file.size > 2 * 1024 * 1024 || file.size < 1)) return setError("Receipt must be up to 2 MB.");
    const [whole, fraction = ""] = amount.split(".");
    setBusy(true); setError(""); setNotice("");
    try {
      const current = await getInventoryContext();
      if (current.businessId !== context.businessId || current.branchId !== context.branchId) throw new Error("The selected branch changed. Reopen the expense form.");
      const created = await kassaPost<{ id: string }>("/api/expenses", { businessId: context.businessId, branchId: context.branchId, amount: whole + "." + fraction.padEnd(2, "0"), category: form.category, description: form.description.trim(), spentAt: form.spentAt });
      setShowForm(false); setForm({ amount: "", category: "", description: "", spentAt: today() }); setFile(null);
      let message = "Expense recorded successfully.";
      if (file) {
        try { await uploadReceipt(context, created.id, file); }
        catch { message = "Expense recorded, but receipt upload failed. Attach the receipt from the expense list; do not create the expense again."; }
      }
      setNotice(message); setMonth(form.spentAt.slice(0, 7)); setRevision(v => v + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to record expense."); }
    finally { setBusy(false); }
  }

  const expenseUrl = (id: string) => "/api/expenses/" + encodeURIComponent(id) + "?businessId=" + encodeURIComponent(context?.businessId ?? "");

  async function saveEdit() {
    if (!context || !editing || busy) return;
    const amount = editing.amount.trim();
    if (!/^(?:0|[1-9]\d{0,10})(?:\.\d{1,2})?$/.test(amount) || Number(amount) <= 0 || !editing.category || !editing.description.trim() || !editing.spentAt) {
      return setError("Enter a positive amount, category, date and description.");
    }
    const [whole, fraction = ""] = amount.split(".");
    setBusy(true); setError(""); setNotice("");
    try {
      await kassaSend("PATCH", expenseUrl(editing.id), {
        amount: whole + "." + fraction.padEnd(2, "0"), category: editing.category,
        description: editing.description.trim(), spentAt: editing.spentAt,
      });
      setEditing(null); setNotice("Expense updated. Totals and profit now use the corrected figures."); setRevision(v => v + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to update this expense."); }
    finally { setBusy(false); }
  }

  async function removeExpense(item: Expense) {
    if (!context || busy) return;
    if (!window.confirm("Delete this expense of " + formatNaira(item.amount) + " (" + item.description + ")? It will no longer count in totals or profit" +
        (item.hasReceipt ? ", and its receipt file is deleted too." : ".") + " This cannot be undone.")) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await kassaSend("DELETE", expenseUrl(item.id));
      if (editing?.id === item.id) setEditing(null);
      setNotice("Expense deleted."); setRevision(v => v + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to delete this expense."); }
    finally { setBusy(false); }
  }

  async function saveReceipt() {
    if (!context || !receiptId || !receiptFile || busy || loading) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const current = await getInventoryContext();
      if (current.businessId !== context.businessId) throw new Error("The selected business changed.");
      await uploadReceipt(context, receiptId, receiptFile);
      setReceiptId(null); setReceiptFile(null); setNotice("Receipt attached."); setRevision(v => v + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to upload receipt."); }
    finally { setBusy(false); }
  }

  const items = data?.items.filter(item => month === "all" || item.spentAt.startsWith(month)) ?? [];
  return <div className="min-h-screen bg-gray-50">
    <KassaSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)}/>
    <main className="min-h-screen lg:ml-[198px]">
      <header className="flex min-h-[80px] items-center gap-3 border-b border-gray-200 bg-white px-4 py-4 sm:px-6 lg:px-8">
        <button type="button" aria-label="Open menu" onClick={() => setSidebarOpen(true)} className="rounded-md p-1.5 text-gray-600 lg:hidden"><Menu size={22}/></button>
        <h1 className="text-xl font-bold text-[#182033]">Expenses</h1>
      </header>
      <div className="space-y-5 p-4 sm:p-6 lg:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="text-sm text-gray-500">Record business expenses and manage receipts.</p><p className="mt-1 text-xs font-medium text-gray-600">{context?.branchName ?? "Loading branch"}</p></div>
          <button type="button" className={buttonClass} disabled={!context || loading || busy} onClick={() => { setShowForm(v => !v); setReceiptId(null); setReceiptFile(null); }}>{showForm ? "Close form" : "+ Add expense"}</button>
        </div>
        {error && <p role="alert" className="rounded-lg border border-red-200 bg-white p-3 text-sm text-red-700">{error}</p>}
        {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
        {showForm && context && <form className="space-y-4 rounded-xl border border-gray-200 bg-white p-5" onSubmit={e => { e.preventDefault(); void save(); }}>
          <h2 className="font-semibold">Record expense · {context.branchName}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium">Amount (₦)<input required inputMode="decimal" className={fieldClass} value={form.amount} onChange={e => setForm(v => ({ ...v, amount: e.target.value }))}/></label>
            <label className="text-sm font-medium">Category<select required className={fieldClass} value={form.category} onChange={e => setForm(v => ({ ...v, category: e.target.value }))}><option value="">Select category</option>{categories.map(c => <option key={c}>{c}</option>)}</select></label>
            <label className="text-sm font-medium">Date<input required type="date" className={fieldClass} value={form.spentAt} onChange={e => setForm(v => ({ ...v, spentAt: e.target.value }))}/></label>
            <label className="text-sm font-medium">Receipt (optional, max 2 MB)<input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className={fieldClass} onChange={e => setFile(e.target.files?.[0] ?? null)}/></label>
          </div>
          <label className="block text-sm font-medium">Description<textarea required maxLength={500} rows={3} className={fieldClass} value={form.description} onChange={e => setForm(v => ({ ...v, description: e.target.value }))}/></label>
          <button className={buttonClass} disabled={busy || loading}>{busy ? "Saving…" : "Save expense"}</button>
        </form>}
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm text-gray-600">Month <input type="month" className="rounded-lg border border-gray-200 bg-white p-2" disabled={busy} value={month === "all" ? "" : month} onChange={e => { if (e.target.value) setMonth(e.target.value); }}/></label>
          <button type="button" disabled={busy} className="rounded-lg border border-gray-200 bg-white p-2 text-sm" onClick={() => setMonth(month === "all" ? today().slice(0, 7) : "all")}>{month === "all" ? "This month" : "All time"}</button>
          <label className="flex items-center gap-2 text-sm text-gray-600"><input type="checkbox" disabled={busy} checked={allBranches} onChange={e => setAllBranches(e.target.checked)}/> All branches</label>
          <button type="button" disabled={busy || loading} className="rounded-lg border border-gray-200 bg-white p-2 text-sm" onClick={() => setRevision(v => v + 1)}>Refresh</button>
        </div>
        {loading && <p role="status" className="text-sm text-gray-500">Loading expenses…</p>}
        {data && context && <>
          <div className="grid gap-4 sm:grid-cols-3">
            {[["Selected period", formatNaira(data.summary.periodTotal)], ["Expense count", String(data.summary.periodCount)], ["All-time expenses", formatNaira(data.summary.allTime)]].map(([label, value]) => <div key={label} className="rounded-xl border border-gray-200 bg-white p-5"><p className="text-sm text-gray-500">{label}</p><p className="mt-2 text-xl font-semibold">{value}</p></div>)}
          </div>
          <section className="rounded-xl border border-gray-200 bg-white p-5">
            <h2 className="mb-3 font-semibold">Expenses by category</h2>
            {data.summary.byCategoryForPeriod.length ? data.summary.byCategoryForPeriod.map(row => <div key={row.category} className="flex justify-between gap-3 border-b border-gray-100 py-2 text-sm last:border-0"><span>{row.category}</span><span className="font-medium">{formatNaira(row.amount)}</span></div>) : <p className="text-sm text-gray-500">No expenses in this period.</p>}
          </section>
          {receiptId && <form className="space-y-3 rounded-xl border border-gray-200 bg-white p-5" onSubmit={e => { e.preventDefault(); void saveReceipt(); }}>
            <h2 className="font-semibold">Attach receipt</h2>
            <p className="text-xs text-gray-500">PDF, PNG, JPEG or WebP, up to 2 MB.</p>
            <input required type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className={fieldClass} onChange={e => setReceiptFile(e.target.files?.[0] ?? null)}/>
            <div className="flex gap-3"><button className={buttonClass} disabled={busy || !receiptFile}>{busy ? "Uploading…" : "Upload receipt"}</button><button type="button" disabled={busy} className="text-sm" onClick={() => { setReceiptId(null); setReceiptFile(null); }}>Cancel</button></div>
          </form>}
          {editing && <form className="space-y-4 rounded-xl border border-gray-200 bg-white p-5" onSubmit={e => { e.preventDefault(); void saveEdit(); }}>
            <h2 className="font-semibold">Correct expense</h2>
            <div className="grid gap-4 sm:grid-cols-3">
              <label className="text-sm font-medium">Amount (₦)<input required inputMode="decimal" className={fieldClass} value={editing.amount} onChange={e => setEditing(v => v && ({ ...v, amount: e.target.value }))}/></label>
              <label className="text-sm font-medium">Category<select required className={fieldClass} value={editing.category} onChange={e => setEditing(v => v && ({ ...v, category: e.target.value }))}>{categories.map(c => <option key={c}>{c}</option>)}</select></label>
              <label className="text-sm font-medium">Date<input required type="date" className={fieldClass} value={editing.spentAt} onChange={e => setEditing(v => v && ({ ...v, spentAt: e.target.value }))}/></label>
            </div>
            <label className="block text-sm font-medium">Description<textarea required maxLength={500} rows={2} className={fieldClass} value={editing.description} onChange={e => setEditing(v => v && ({ ...v, description: e.target.value }))}/></label>
            <div className="flex gap-3"><button className={buttonClass} disabled={busy}>{busy ? "Saving…" : "Save changes"}</button><button type="button" disabled={busy} className="rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm" onClick={() => setEditing(null)}>Cancel</button></div>
          </form>}
          <section className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
            <div className="border-b border-gray-100 p-5"><h2 className="font-semibold">Expense history</h2><p className="mt-1 text-xs text-gray-500">Latest {data.historyLimit} records across the selected scope; totals include all records.</p></div>
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead className="border-b border-gray-100 text-xs uppercase text-gray-500"><tr>{["Date", "Description", "Category", "Branch", "Amount", "Receipt", "Actions"].map(h => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr></thead>
              <tbody>{items.map(item => <tr key={item.id} className="border-b border-gray-100 last:border-0">
                <td className="whitespace-nowrap px-4 py-3">{item.spentAt}</td><td className="max-w-xs break-words px-4 py-3">{item.description}</td><td className="px-4 py-3">{item.category}</td><td className="px-4 py-3">{item.branchName}</td><td className="whitespace-nowrap px-4 py-3 font-medium">{formatNaira(item.amount)}</td>
                <td className="whitespace-nowrap px-4 py-3">{item.hasReceipt ? <a href={receiptUrl(context, item.id)} className="font-medium text-emerald-800 hover:underline">Download</a> : <button type="button" disabled={busy} className="font-medium text-emerald-800 hover:underline" onClick={() => { setReceiptId(item.id); setReceiptFile(null); setShowForm(false); }}>Attach receipt</button>}</td>
                <td className="whitespace-nowrap px-4 py-3">
                  <button type="button" disabled={busy} className="font-medium text-emerald-800 hover:underline disabled:opacity-50" onClick={() => { setEditing({ id: item.id, amount: item.amount, category: item.category, description: item.description, spentAt: item.spentAt.slice(0, 10) }); setError(""); setNotice(""); }}>Edit</button>
                  <button type="button" disabled={busy} className="ml-4 font-medium text-red-700 hover:underline disabled:opacity-50" onClick={() => void removeExpense(item)}>Delete</button>
                </td>
              </tr>)}{!items.length && <tr><td colSpan={7} className="p-5 text-center text-gray-500">No recent records match this period.</td></tr>}</tbody>
            </table>
          </section>
        </>}
      </div>
    </main>
  </div>;
}
