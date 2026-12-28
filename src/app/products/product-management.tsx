"use client";

import { useEffect, useState } from "react";
import {
  formatNaira, getProductHistory, mutateInventoryProduct,
  type InventoryContext, type InventoryProduct, type ProductHistory,
} from "@/lib/inventory-client";
import { productImageUrl, removeProductPhoto, uploadProductPhoto } from "@/lib/product-image";

type Props = {
  product: InventoryProduct;
  context: InventoryContext;
  categories: { id: string; name: string; status: string }[];
  onClose: () => void;
  onSaved: () => void;
};

const fieldClass = "w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm";
const actionClass = "rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50";
const secondaryClass = "rounded-lg border border-gray-200 px-4 py-2.5 text-sm text-gray-700 disabled:opacity-50";
const moneyPattern = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;

const MOVEMENT_LABELS: Record<string, string> = {
  RESTOCK: "Restock", ADJUSTMENT: "Stock correction", INITIAL_STOCK: "Opening stock",
  SALE: "Sale", SALE_REVERSAL: "Returned to stock",
};

/** Who changed this product's stock and prices. Read-only. */
function ProductHistoryPanel({ product, context }: { product: InventoryProduct; context: InventoryContext }) {
  const [history, setHistory] = useState<ProductHistory | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    getProductHistory(context, product.id)
      .then((data) => { if (active) setHistory(data); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Unable to load history."); });
    return () => { active = false; };
  }, [context, product.id]);
  const when = (value: string) => new Date(value).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" });
  if (error) return <p role="alert" className="text-sm text-red-700">{error}</p>;
  if (!history) return <p className="text-sm text-gray-500">Loading history…</p>;
  return <div className="space-y-5 text-sm">
    <section>
      <h3 className="font-semibold text-gray-900">Price changes</h3>
      {history.priceChanges.length === 0 ? <p className="mt-1 text-gray-500">No price changes recorded yet.</p> :
        <ul className="mt-2 divide-y divide-gray-100">
          {history.priceChanges.map((change) => <li key={change.id} className="py-2">
            <p className="text-gray-900">
              {change.oldSellingPrice !== change.newSellingPrice &&
                <>Selling price {formatNaira(change.oldSellingPrice)} → {formatNaira(change.newSellingPrice)}. </>}
              {change.oldCostPrice !== change.newCostPrice &&
                <>Cost price {change.oldCostPrice === null ? "not set" : formatNaira(change.oldCostPrice)} → {change.newCostPrice === null ? "not set" : formatNaira(change.newCostPrice)}.</>}
            </p>
            <p className="text-xs text-gray-500">{when(change.createdAt)} · {change.by ?? "Not recorded"}</p>
          </li>)}
        </ul>}
    </section>
    <section>
      <h3 className="font-semibold text-gray-900">Stock changes in this branch</h3>
      {history.movements.length === 0 ? <p className="mt-1 text-gray-500">No stock changes recorded yet.</p> :
        <ul className="mt-2 divide-y divide-gray-100">
          {history.movements.map((move) => <li key={move.id} className="py-2">
            <p className="text-gray-900">
              <b>{move.delta > 0 ? "+" + move.delta : move.delta}</b> · {MOVEMENT_LABELS[move.reason] ?? move.reason}
              {move.reference ? " · " + move.reference : ""}
            </p>
            {move.note && <p className="text-xs text-gray-600">{move.note}</p>}
            <p className="text-xs text-gray-500">
              {when(move.createdAt)} · {move.by ?? (move.reason === "SALE" || move.reason === "SALE_REVERSAL" ? "See the sale" : "Not recorded")}
            </p>
          </li>)}
        </ul>}
      <p className="mt-2 text-xs text-gray-500">Showing the latest 100 of each. Entries from before this was added have no name.</p>
    </section>
  </div>;
}

export default function ProductManagement({ product, context, categories, onClose, onSaved }: Props) {
  const [mode, setMode] = useState<"edit" | "stock" | "history">( "edit");
  const [form, setForm] = useState({
    name: product.name, sku: product.sku, barcode: product.barcode ?? "",
    categoryId: product.categoryId ?? "", brand: product.brand ?? "", unit: product.unit ?? "",
    description: product.description ?? "", sellingPrice: product.price,
    costPrice: product.costPrice ?? "", lowStockThreshold: String(product.lowStockThreshold),
    expiryDate: product.expiryDate ?? "",
  });
  const [quantity, setQuantity] = useState(String(product.stock));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [imageVersion, setImageVersion] = useState(product.imageVersion ?? null);
  const [photoChanged, setPhotoChanged] = useState(false);
  async function changePhoto(file: File | undefined) {
    if (!file || busy) return;
    setBusy(true); setError("");
    try { setImageVersion(await uploadProductPhoto(context, product.id, file)); setPhotoChanged(true); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The photo could not be saved."); }
    finally { setBusy(false); }
  }
  async function removePhoto() {
    if (busy || !window.confirm("Remove this product's photo?")) return;
    setBusy(true); setError("");
    try { await removeProductPhoto(context, product.id); setImageVersion(null); setPhotoChanged(true); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The photo could not be removed."); }
    finally { setBusy(false); }
  }
  // A photo change is saved at once; the list behind is refreshed when the panel closes.
  const close = () => { if (photoChanged) onSaved(); else onClose(); };
  async function save(action: "edit" | "archive" | "adjust-stock", data: Record<string, unknown>) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      await mutateInventoryProduct(context, product.id, action, data);
      onSaved();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save product."); }
    finally { setBusy(false); }
  }
  function saveDetails() {
    if (!form.name.trim() || !form.sku.trim() || !form.categoryId) return setError("Name, SKU and category are required.");
    if (!moneyPattern.test(form.sellingPrice.trim()) || (form.costPrice.trim() && !moneyPattern.test(form.costPrice.trim()))) return setError("Enter valid prices with up to two decimal places.");
    if (!/^\d+$/.test(form.lowStockThreshold) || Number(form.lowStockThreshold) > 100000000) return setError("Enter a valid whole low-stock threshold.");
    void save("edit", { ...form, sellingPrice: form.sellingPrice.trim(), costPrice: form.costPrice.trim() || null, lowStockThreshold: Number(form.lowStockThreshold) });
  }
  function correctStock() {
    if (!/^\d+$/.test(quantity) || Number(quantity) > 100000000 || !reason.trim()) return setError("Enter a valid whole stock count and a reason.");
    void save("adjust-stock", { expectedStock: product.stock, correctedStock: Number(quantity), reason: reason.trim() });
  }
  const fields = [
    ["name", "Product name", 200], ["sku", "SKU", 100], ["barcode", "Barcode", 100],
    ["brand", "Brand", 120], ["unit", "Unit", 50], ["description", "Description", 1000],
    ["sellingPrice", "Selling price (₦)", 15], ["costPrice", "Cost price (₦)", 15],
    ["lowStockThreshold", "Low-stock threshold", 9],
  ] as const;
  return <div role="dialog" aria-modal="true" aria-label="Manage product" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
    <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl bg-white p-5 shadow-xl">
      <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-semibold text-gray-900">{product.archivedAt ? "Restore product" : "Manage product"}</h2><button type="button" disabled={busy} onClick={close} className={secondaryClass}>Close</button></div>
      <p className="mt-1 text-sm text-gray-500">{product.name} · {context.branchName}</p>
      {product.archivedAt ? <div className="mt-5 space-y-3">
        <p className="text-sm text-gray-600">Restore this product to the business catalogue? Its previous stock and sale history will remain unchanged.</p>
        <button type="button" disabled={busy} className={actionClass} onClick={() => void save("archive", { archived: false })}>Restore product</button>
      </div> : <>
        <div className="my-4 flex flex-wrap gap-2">
          <button type="button" disabled={busy} className={mode === "edit" ? actionClass : secondaryClass} onClick={() => { setMode("edit"); setError(""); }}>Edit details</button>
          <button type="button" disabled={busy} className={mode === "stock" ? actionClass : secondaryClass} onClick={() => { setMode("stock"); setError(""); }}>Correct stock</button>
          <button type="button" disabled={busy} className={mode === "history" ? actionClass : secondaryClass} onClick={() => { setMode("history"); setError(""); }}>History</button>
        </div>
        {mode === "history" ? <ProductHistoryPanel product={product} context={context}/> : mode === "edit" ? <form onSubmit={e => { e.preventDefault(); saveDetails(); }} className="space-y-3">
          <div className="flex flex-wrap items-center gap-4 rounded-lg border border-gray-100 p-3">
            {imageVersion ? (
              // eslint-disable-next-line @next/next/no-img-element -- served by our own signed-in route
              <img src={productImageUrl(context.businessId, { id: product.id, imageVersion })} alt={"Photo of " + product.name} className="h-20 w-20 rounded-lg border border-gray-200 object-cover"/>
            ) : <div className="flex h-20 w-20 items-center justify-center rounded-lg border-2 border-dashed border-gray-200 text-xs text-gray-400">No photo</div>}
            <div className="space-x-3 text-sm">
              <label htmlFor="manage-product-photo" className="cursor-pointer font-medium text-emerald-800 underline">{imageVersion ? "Change photo" : "Add photo"}</label>
              <input id="manage-product-photo" type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={busy}
                onChange={e => { void changePhoto(e.target.files?.[0]); e.target.value = ""; }}/>
              {imageVersion && <button type="button" disabled={busy} className="font-medium text-red-700 underline" onClick={() => void removePhoto()}>Remove photo</button>}
            </div>
          </div>
          <p className="text-xs text-gray-500">Product details apply across all branches.</p>
          {fields.map(([key, label, maxLength]) => <label key={key} className="block text-sm font-medium text-gray-700">{label}
            <input disabled={busy} className={fieldClass} maxLength={maxLength} value={form[key]} onChange={e => setForm(v => ({ ...v, [key]: e.target.value }))}/>
          </label>)}
          <label className="block text-sm font-medium text-gray-700">Expiry date (optional)
            <input type="date" disabled={busy} className={fieldClass} value={form.expiryDate} onChange={e => setForm(v => ({ ...v, expiryDate: e.target.value }))}/>
          </label>
          <label className="block text-sm font-medium text-gray-700">Category
            <select disabled={busy} value={form.categoryId} className={fieldClass} onChange={e => setForm(v => ({ ...v, categoryId: e.target.value }))}>
              <option value="">Select active category</option>
              {categories.filter(c => c.status === "Active").map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <button disabled={busy} className={actionClass} type="submit">{busy ? "Saving…" : "Save changes"}</button>
        </form> : <form onSubmit={e => { e.preventDefault(); correctStock(); }} className="space-y-3">
          <p className="text-sm text-gray-600">Current branch stock: {product.stock}. Enter the actual counted stock, not the difference.</p>
          <label className="block text-sm font-medium text-gray-700">Corrected stock<input disabled={busy} className={fieldClass} inputMode="numeric" value={quantity} onChange={e => setQuantity(e.target.value)}/></label>
          <label className="block text-sm font-medium text-gray-700">Reason<textarea disabled={busy} className={fieldClass} maxLength={500} value={reason} onChange={e => setReason(e.target.value)}/></label>
          <button type="submit" disabled={busy} className={actionClass}>{busy ? "Saving…" : "Confirm stock correction"}</button>
        </form>}
        <div className="mt-5 border-t border-gray-200 pt-4">
          <button type="button" disabled={busy} className="text-sm font-semibold text-red-700 disabled:opacity-50" onClick={() => {
            if (window.confirm("Archive this product in every branch? Stock and historical sales will be retained.")) void save("archive", { archived: true });
          }}>Archive product</button>
        </div>
      </>}
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    </div>
  </div>;
}
