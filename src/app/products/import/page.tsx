"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Menu } from "lucide-react";
import KassaSidebar from "@/components/KassaSidebar";
import { getInventoryContext, type InventoryContext } from "@/lib/inventory-client";
import { kassaSend } from "@/lib/kassa-client";
import {
  errorReport, IMPORT_BATCH, importColumns, importTemplate, parseProductImport, type ParsedRow,
} from "@/lib/product-import";

type BatchResult = { results: { row: number; sku: string; status: "created" | "error"; message?: string }[]; createdCategories: number };
type Failure = { line: number; sku: string; name: string; reason: string };

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url; link.download = name;
  document.body.appendChild(link); link.click(); link.remove();
  URL.revokeObjectURL(url);
}

// Add many products at once from a spreadsheet saved as CSV. Owner only.
export default function ImportProductsPage() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [context, setContext] = useState<InventoryContext | null>(null);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<ParsedRow[] | null>(null);
  const [ignored, setIgnored] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [outcome, setOutcome] = useState<{ created: number; categories: number; failures: Failure[]; stopped: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    const load = () => { getInventoryContext().then((value) => { if (live) setContext(value); }).catch(() => { if (live) setContext(null); }); };
    const first = setTimeout(load, 0);
    window.addEventListener("branchChanged", load);
    return () => { live = false; clearTimeout(first); window.removeEventListener("branchChanged", load); };
  }, []);

  async function choose(file: File | undefined) {
    setError(""); setRows(null); setOutcome(null); setIgnored([]); setFileName("");
    if (!file) return;
    if (/\.xlsx?$/i.test(file.name)) {
      return setError("That is an Excel workbook. In Excel choose File > Save As > CSV UTF-8 (Comma delimited), then upload the .csv file.");
    }
    if (file.size > 3 * 1024 * 1024) return setError("That file is larger than 3 MB. Split it into smaller files.");
    const parsed = parseProductImport(await file.text());
    if (!parsed.ok) return setError(parsed.message);
    setFileName(file.name); setRows(parsed.rows); setIgnored(parsed.ignoredColumns);
  }

  async function runImport() {
    if (!context || !rows || busy) return;
    const ready = rows.filter((row) => !row.problem);
    const failures: Failure[] = rows.filter((row) => row.problem)
      .map((row) => ({ line: row.line, sku: row.values.sku, name: row.values.name, reason: row.problem }));
    let created = 0, categories = 0, stopped = "";
    setBusy(true); setError(""); setProgress(0);
    for (let start = 0; start < ready.length; start += IMPORT_BATCH) {
      const batch = ready.slice(start, start + IMPORT_BATCH);
      try {
        const result = await kassaSend<BatchResult>("POST", "/api/inventory/products/bulk", {
          businessId: context.businessId, branchId: context.branchId, rows: batch.map((row) => row.values),
        });
        categories += result.createdCategories;
        for (const item of result.results) {
          const source = batch[item.row];
          if (item.status === "created") created++;
          else if (source) failures.push({ line: source.line, sku: source.values.sku, name: source.values.name, reason: item.message ?? "Not added." });
        }
      } catch (cause) {
        // Stop here: rows already sent are saved, and the rest are reported so nothing is silently lost.
        stopped = cause instanceof Error ? cause.message : "The upload was interrupted.";
        for (const row of ready.slice(start)) {
          failures.push({ line: row.line, sku: row.values.sku, name: row.values.name, reason: "Not sent: " + stopped });
        }
        break;
      }
      setProgress(Math.min(ready.length, start + batch.length));
    }
    failures.sort((a, b) => a.line - b.line);
    setOutcome({ created, categories, failures, stopped });
    setRows(null); setFileName(""); setBusy(false);
    if (input.current) input.current.value = "";
  }

  const ready = rows?.filter((row) => !row.problem).length ?? 0;
  const flagged = rows?.filter((row) => row.problem) ?? [];
  const isOwner = context?.myRole === "Owner";
  const card = "rounded-xl border border-gray-200 bg-white p-5";
  const button = "rounded-lg bg-emerald-800 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50";
  const plain = "rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm font-semibold text-gray-800";

  return (
    <div className="min-h-screen bg-gray-50">
      <KassaSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)}/>
      <main className="min-h-screen lg:ml-[198px]">
        <header className="flex min-h-[80px] items-center gap-3 border-b border-gray-200 bg-white px-4 py-4 sm:px-6 lg:px-8">
          <button type="button" aria-label="Open menu" onClick={() => setSidebarOpen(true)} className="rounded-md p-1.5 text-gray-600 lg:hidden"><Menu size={22}/></button>
          <div>
            <h1 className="text-xl font-bold text-[#182033]">Import products</h1>
            <p className="text-xs text-gray-500">Add many products at once from a spreadsheet{context ? " · stock goes to " + context.branchName : ""}</p>
          </div>
        </header>
        <div className="max-w-4xl space-y-5 p-4 sm:p-6 lg:p-8">
          {context && !isOwner && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Only the business owner can import products.</p>}
          {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}

          <section className={card}>
            <h2 className="font-semibold text-gray-900">1. Prepare your file</h2>
            <p className="mt-2 text-sm leading-6 text-gray-600">
              Use one row per product, with these headings: {importColumns.map((column) => column.title).join(", ")}.
              Product name, SKU, Category and Selling price are required. Stock defaults to 0 and the low-stock level to 5.
              Write expiry dates as 2027-08-31 or 31/08/2027.
            </p>
            <p className="mt-2 text-sm leading-6 text-gray-600">
              In Excel, save with File &gt; Save As &gt; CSV UTF-8. Categories that do not exist yet are created.
              Products that already exist (same SKU or barcode) are left unchanged and listed in the report.
            </p>
            <button type="button" className={plain + " mt-4"} onClick={() => download("kassa-products-template.csv", importTemplate())}>Download template</button>
          </section>

          <section className={card}>
            <h2 className="font-semibold text-gray-900">2. Upload it</h2>
            <label className="mt-3 block text-sm font-medium text-gray-700" htmlFor="import-file">CSV file</label>
            <input id="import-file" ref={input} type="file" accept=".csv,text/csv" disabled={busy || !isOwner}
              onChange={(event) => { void choose(event.target.files?.[0]); }}
              className="mt-1 block w-full text-sm text-gray-700 file:mr-3 file:rounded-lg file:border-0 file:bg-emerald-50 file:px-4 file:py-2 file:text-sm file:font-semibold file:text-emerald-800"/>
            {rows && (
              <div className="mt-4 space-y-3">
                <p className="text-sm text-gray-800">
                  <b>{fileName}</b>: {rows.length.toLocaleString("en-NG")} {rows.length === 1 ? "row" : "rows"} found.{" "}
                  {ready.toLocaleString("en-NG")} ready to import{flagged.length ? ", " + flagged.length.toLocaleString("en-NG") + " need fixing and will be skipped" : ""}.
                </p>
                {ignored.length > 0 && <p className="text-xs text-gray-500">Columns not used: {ignored.join(", ")}.</p>}
                {flagged.length > 0 && (
                  <ul className="max-h-40 overflow-y-auto rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    {flagged.slice(0, 50).map((row) => <li key={row.line}>Row {row.line}: {row.problem}</li>)}
                    {flagged.length > 50 && <li>…and {flagged.length - 50} more.</li>}
                  </ul>
                )}
                <div className="overflow-x-auto rounded-lg border border-gray-200">
                  <table className="min-w-full text-left text-xs">
                    <thead className="bg-gray-50 text-gray-500"><tr>{["Row", "Product name", "SKU", "Category", "Selling price", "Stock", "Expiry date"].map((title) => <th key={title} className="px-3 py-2">{title}</th>)}</tr></thead>
                    <tbody>
                      {rows.slice(0, 8).map((row) => (
                        <tr key={row.line} className={"border-t border-gray-100 " + (row.problem ? "bg-amber-50" : "")}>
                          <td className="px-3 py-2">{row.line}</td><td className="px-3 py-2">{row.values.name}</td>
                          <td className="px-3 py-2">{row.values.sku}</td><td className="px-3 py-2">{row.values.category}</td>
                          <td className="px-3 py-2">{row.values.sellingPrice}</td><td className="px-3 py-2">{row.values.currentStock || "0"}</td>
                          <td className="px-3 py-2">{row.values.expiryDate}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {rows.length > 8 && <p className="text-xs text-gray-500">Showing the first 8 rows.</p>}
                <button type="button" className={button} disabled={busy || !ready || !isOwner} onClick={() => void runImport()}>
                  {busy ? "Importing " + progress.toLocaleString("en-NG") + " of " + ready.toLocaleString("en-NG") + "…" : "Import " + ready.toLocaleString("en-NG") + (ready === 1 ? " product" : " products")}
                </button>
              </div>
            )}
          </section>

          {outcome && (
            <section className={card} aria-live="polite">
              <h2 className="font-semibold text-gray-900">Result</h2>
              <p role="status" className="mt-2 text-sm text-gray-800">
                {outcome.created.toLocaleString("en-NG")} {outcome.created === 1 ? "product was" : "products were"} added
                {outcome.categories ? ", " + outcome.categories + (outcome.categories === 1 ? " new category" : " new categories") + " created" : ""}.{" "}
                {outcome.failures.length ? outcome.failures.length.toLocaleString("en-NG") + (outcome.failures.length === 1 ? " row was" : " rows were") + " not added." : "Every row was added."}
              </p>
              {outcome.stopped && <p className="mt-2 text-sm text-red-700">The upload stopped early: {outcome.stopped} Rows added before that are saved.</p>}
              {outcome.failures.length > 0 && (
                <>
                  <ul className="mt-3 max-h-56 overflow-y-auto rounded-lg border border-gray-200 p-3 text-xs text-gray-700">
                    {outcome.failures.slice(0, 100).map((failure) => <li key={failure.line}>Row {failure.line}{failure.sku ? " (" + failure.sku + ")" : ""}: {failure.reason}</li>)}
                    {outcome.failures.length > 100 && <li>…and {outcome.failures.length - 100} more in the report.</li>}
                  </ul>
                  <button type="button" className={plain + " mt-3"} onClick={() => download("kassa-import-errors.csv", errorReport(outcome.failures))}>Download error report</button>
                </>
              )}
              <div className="mt-4"><Link href="/products" className="text-sm font-semibold text-emerald-800">Back to products</Link></div>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
