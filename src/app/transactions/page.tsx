"use client";

import KassaHeaderActions from "@/components/KassaHeaderActions";
import { useSelectedBranchName } from "@/lib/browser-state";

import { useState ,useEffect} from "react";
import Link from "next/link";
import {
  ChevronDown,
  Menu,
  Search,
} from "lucide-react";

import KassaSidebar from "@/components/KassaSidebar";
import { getInventoryContext, formatNaira } from "@/lib/inventory-client";
import {
  fetchAllSales, listReportedSales, listReviewQueue, listSalesPage, saleStatusLabel, type ReportedSale,
  type SalesFilters, type SalesPage, type SavedSale,
} from "@/lib/sales-client";

type TransactionRow = {
  id: string; reference: string; customer: string; customerDisplay: string; cashier: string;
  channel: string; items: string; amount: string; status: string;
  time: string; createdAt: string; total: number; testMode: boolean;
};
const channelLabels: Record<string, string> = {
  CASH: "Cash", BANK_TRANSFER: "Transfer", POS: "POS", CARD: "Card",
  USSD: "USSD", WALLET: "Kassa Wallet",
};
/** Keep the true customer identity separate from the list's fallback label. */
function customerDisplay(customer: string | null | undefined, channel: string): string {
  const name = customer?.trim() ?? "";
  if (name && !/^(walk-in customer|customer details unavailable)$/i.test(name)) return name;
  return channel === "Transfer" ? "Bank transfer"
    : channel === "Not set" ? "Customer details unavailable" : channel;
}
function toTransactionRow(sale: SavedSale): TransactionRow {
  const payment = sale.payments[0];
  const status = payment?.status === "FAILED" ? "Failed" : saleStatusLabel(sale.status);
  const channel = channelLabels[payment?.channel ?? ""] ?? "Not set";
  return {
    id: sale.id, reference: sale.reference, customer: sale.customer ?? "",
    customerDisplay: customerDisplay(sale.customer, channel),
    cashier: sale.cashier, channel,
    items: sale.items.length + (sale.items.length === 1 ? " item" : " items"),
    amount: formatNaira(sale.total), status,
    time: new Date(sale.createdAt).toLocaleString("en-NG"),
    createdAt: sale.createdAt, total: Number(sale.total),
    testMode: payment?.provider === "PAYSTACK_TEST",
  };
}

function StatusBadge({ status }: { status: string }) {
  const styles = {
    Success: "bg-[#E8F3DC] text-[#32651C]",
    Failed: "bg-[#FCE5E5] text-[#A42626]",
    Pending: "bg-[#FCEED8] text-[#8A4F05]",
    "Needs review": "bg-[#FCEED8] text-[#8A4F05]",
    Cancelled: "bg-gray-100 text-gray-600",
    Refunded: "bg-gray-100 text-gray-600",
    "Partial refund": "bg-gray-100 text-gray-600",
  };

  return (
    <span
      className={`inline-flex whitespace-nowrap rounded-full px-3 py-[5px] text-[11px] font-semibold ${
        styles[status as keyof typeof styles] ?? "bg-gray-100 text-gray-600"
      }`}
    >
      {status}
    </span>
  );
}

function FilterDropdown({
  selected,
  options,
  onSelect,
}: {
  selected: string;
  options: string[];
  onSelect: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
 
  return (
    <div className="relative shrink-0">
      <select aria-label="Select transaction filter" value={selected}
        onChange={(event) => onSelect(event.target.value)}
        className="max-w-[170px] shrink-0 rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-sm text-gray-700 sm:hidden">
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
      <div className="hidden sm:block">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex items-center gap-1 whitespace-nowrap rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm text-gray-600 hover:bg-gray-50"
      >
        {selected}
        <ChevronDown size={14} className={`transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
 
      {open && (
        <div className="absolute left-0 top-full z-50 mt-2 w-48 rounded-lg border border-gray-200 bg-white p-1 shadow-lg">
          {options.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => {
                onSelect(option);
                setOpen(false);
              }}
              className="w-full rounded-md px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
            >
              {option}
            </button>
          ))}
        </div>
      )}
      </div>
    </div>
  );
}

function SummaryCard({
  title,
  value,
  valueClass = "text-[#182033]",
}: {
  title: string;
  value: string;
  valueClass?: string;
}) {
  return (
    <div className="min-h-[88px] w-full rounded-[11px] border border-[#DFE3E8] bg-white px-4 py-4 sm:px-[23px] sm:py-[18px]">
      <p className="text-[12px] text-[#70798A]">{title}</p>

      <p
        className={`mt-1 text-[19px] font-bold tracking-[-0.3px] sm:text-[22px] ${valueClass}`}
      >
        {value}
      </p>
    </div>
  );
}

const PAGE_SIZE = 25;
const CHANNEL_FILTERS: Record<string, SalesFilters["channel"]> = {
  Transfer: "BANK_TRANSFER", Cash: "CASH", POS: "POS", USSD: "USSD", Card: "CARD", "Kassa Wallet": "WALLET",
};
const STATUS_FILTERS: Record<string, SalesFilters["status"]> = {
  Successful: "SUCCESS", Failed: "FAILED", Pending: "PENDING", Cancelled: "CANCELLED",
  Refunded: "REFUNDED", "Needs review": "NEEDS_REVIEW",
};
/** Screen choices become server filters; dates are calendar days in Africa/Lagos (UTC+1). */
function filtersFor(search: string, channel: string, status: string, period: string): SalesFilters {
  const lagos = new Date(Date.now() + 3600000);
  const day = (date: Date) => date.toISOString().slice(0, 10);
  const today = day(lagos);
  const back = (days: number) => day(new Date(lagos.getTime() - days * 86400000));
  const from = period === "Last 7 days" ? back(6) : period === "Last 30 days" ? back(29)
    : period === "This month" ? today.slice(0, 8) + "01" : period === "This year" ? today.slice(0, 5) + "01-01" : undefined;
  return {
    ...(search ? { q: search } : {}),
    ...(CHANNEL_FILTERS[channel] ? { channel: CHANNEL_FILTERS[channel] } : {}),
    ...(STATUS_FILTERS[status] ? { status: STATUS_FILTERS[status] } : {}),
    ...(from ? { from, to: today } : {}),
  };
}

export default function TransactionsPage() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [selectedChannels, setSelectedChannels] = useState("All Channels");
  const [selectedStatuses, setSelectedStatuses] = useState("All statuses");
  const [selected7Days, setSelected7Days] = useState("Last 7 days");
  const [pageNumber, setPageNumber] = useState(1);
  const [result, setResult] = useState<SalesPage | null>(null);
  const [query, setQuery] = useState("");
  // The search is sent to the server a moment after typing stops.
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState("");
  // Offline sales the server held because they did not match the catalogue.
  const [reviewQueue, setReviewQueue] = useState<SavedSale[]>([]);
  const [reported, setReported] = useState<ReportedSale[]>([]);
  const [showReported, setShowReported] = useState(false);

  // Branch selected from the dashboard
  const branchName = useSelectedBranchName();
  const [loadedBranch, setLoadedBranch] = useState<{ selected: string; name: string } | null>(null);
  const selectedBranch = loadedBranch?.selected === branchName ? loadedBranch.name : branchName;

  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(query.trim()); setPageNumber(1); }, 350);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    let active = true;
    async function loadSales() {
      setLoading(true);
      try {
        const context = await getInventoryContext();
        const page = await listSalesPage(context,
          filtersFor(search, selectedChannels, selectedStatuses, selected7Days), pageNumber, PAGE_SIZE);
        if (!active) return;
        setLoadedBranch({ selected: branchName, name: context.branchName });
        setResult(page);
        setError("");
      } catch (cause) {
        if (active) {
          setResult(null);
          setError(cause instanceof Error ? cause.message : "Unable to load transactions.");
        }
      } finally { if (active) setLoading(false); }
    }
    void loadSales();
    return () => { active = false; };
  }, [branchName, search, selectedChannels, selectedStatuses, selected7Days, pageNumber]);

  useEffect(() => {
    let active = true;
    // Held sales can be older than the dates in view, so they are fetched on their own.
    getInventoryContext().then((context) => listReviewQueue(context))
      .then((held) => { if (active) setReviewQueue(held); })
      .catch(() => { if (active) setReviewQueue([]); });
    // Problems staff reported to Kassa support, so the business sees them too.
    getInventoryContext().then((context) => listReportedSales(context))
      .then((items) => { if (active) setReported(items); })
      .catch(() => { if (active) setReported([]); });
    return () => { active = false; };
  }, [branchName]);

  const transactions = (result?.items ?? []).map(toTransactionRow);
  const total = result?.total ?? 0;
  const pages = result?.pages ?? 1;
  const firstRow = total === 0 ? 0 : (pageNumber - 1) * PAGE_SIZE + 1;
  const lastRow = Math.min(total, (pageNumber - 1) * PAGE_SIZE + transactions.length);
  // A filter change always starts again from the first page.
  const choose = (setter: (value: string) => void) => (value: string) => { setter(value); setPageNumber(1); };

  async function exportTransactions() {
    if (exporting) return;
    setExporting("Preparing export…"); setError("");
    try {
      const context = await getInventoryContext();
      const sales = await fetchAllSales(context,
        filtersFor(search, selectedChannels, selectedStatuses, selected7Days),
        (count) => setExporting("Exporting " + count.toLocaleString("en-NG") + " sales…"));
      const rows = [["Reference", "Customer", "Cashier", "Channel", "Items", "Amount (NGN)", "Status", "Created At", "Non-live transaction"],
        ...sales.map(toTransactionRow).map((row) => [row.reference, row.customer, row.cashier, row.channel,
          row.items, String(row.total), row.status, row.createdAt, row.testMode ? "YES" : "NO"])];
      const safe = (value: string) => {
        const text = /^[=+@-]/.test(value) ? "'" + value : value;
        return '"' + text.replaceAll('"', '""') + '"';
      };
      const csv = rows.map((cells) => cells.map(safe).join(",")).join("\r\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "kassa-sales.csv";
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to export transactions.");
    } finally { setExporting(""); }
  }

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#F5F6F8]">
      <KassaSidebar
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />

      <main className="min-h-screen lg:ml-[198px]">
        {/* Header */}
        <header className="flex min-h-[80px] items-center justify-between gap-4 border-b border-[#E5E7EB] bg-white px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="shrink-0 rounded-md p-1.5 text-[#374151] transition hover:bg-[#F3F4F6] lg:hidden"
              aria-label="Open menu"
            >
              <Menu size={22} />
            </button>

            <h1 className="truncate text-[18px] font-bold text-[#182033] sm:text-[20px] lg:text-[21px]">
              Transactions
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-3 sm:gap-5">
            {/* Branch display - no dropdown */}
            <div className="hidden w-[130px] sm:block sm:w-[150px] lg:w-[162px]">
              <div className="flex h-[34px] w-full items-center justify-between rounded-[9px] border border-[#D8DCE3] bg-white px-3 text-[12px] text-[#374151] sm:text-[13px]">
                <span className="truncate">{selectedBranch}</span>
              </div>
            </div>
            <KassaHeaderActions />
          </div>
        </header>

        {/* Page content */}
        <section className="px-4 pb-8 pt-6 sm:px-6 sm:pt-8 lg:px-8 lg:pb-10 lg:pt-12">
          {/* Filters */}
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-[15px]">
            {/* Search */}
            <div className="relative w-full sm:w-[265px]">
              <Search
                size={19}
                className="absolute left-[13px] top-[11px] text-[#9BA4B3]"
              />

              <input
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search customer, cashier or reference"
                className="h-[42px] w-full rounded-[8px] border border-[#D4D9E0] bg-white pl-[40px] pr-[12px] text-[13px] text-[#374151] outline-none placeholder:text-[#9BA4B3] focus:border-[#08745F]"
              />
            </div>

            {/* Filter row: horizontal scroll on mobile instead of wrapping/overflow */}
            <div className="flex min-w-0 max-w-full gap-3 overflow-x-auto overscroll-x-contain pb-2 [scrollbar-width:thin] sm:flex-wrap sm:gap-[15px] sm:overflow-visible sm:pb-0">
              <FilterDropdown
                selected={selectedChannels}
                options={["All Channels", "Transfer", "Cash", "POS", "USSD", "Card", "Kassa Wallet"]}
                onSelect={choose(setSelectedChannels)}
              />

              <FilterDropdown
                selected={selectedStatuses}
                options={["All statuses", "Successful", "Failed", "Pending", "Cancelled", "Refunded", "Needs review"]}
                onSelect={choose(setSelectedStatuses)}
              />

              <FilterDropdown
                selected={selected7Days}
                options={["Last 7 days", "Last 30 days", "This month", "This year", "All time"]}
                onSelect={choose(setSelected7Days)}
              />
            </div>

            <button type="button" onClick={() => void exportTransactions()} disabled={loading || !!exporting || total === 0}
              className="h-[42px] w-full rounded-[8px] border border-[#D4D9E0] bg-white px-[17px] text-[13px] font-semibold text-[#394355] disabled:opacity-50 sm:ml-auto sm:w-auto">
              {exporting || "Export"}
            </button>
          </div>

          {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
          {reviewQueue.length > 0 && (
            <section className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4">
              <h2 className="text-sm font-semibold text-amber-900">
                {reviewQueue.length} offline {reviewQueue.length === 1 ? "sale needs" : "sales need"} the owner&apos;s review
              </h2>
              <p className="mt-1 text-xs leading-5 text-amber-900">
                These were collected without internet and did not match the catalogue when uploaded.
                They are not counted as revenue and no stock has moved until the owner approves them.
              </p>
              <ul className="mt-3 space-y-2">
                {reviewQueue.map((sale) => (
                  <li key={sale.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-3 text-sm">
                    <span>
                      <b>{formatNaira(sale.total)}</b> · {sale.cashier} · {new Date(sale.createdAt).toLocaleString("en-NG")}
                    </span>
                    <Link href={"/transactions/" + encodeURIComponent(sale.id)} className="font-semibold text-emerald-800">Review</Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {reported.length > 0 && (
            <section className="mt-4 rounded-xl border border-gray-200 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-gray-900">
                  {reported.length} {reported.length === 1 ? "sale was" : "sales were"} reported to Kassa support in the last 90 days
                </h2>
                <button type="button" onClick={() => setShowReported((value) => !value)} className="text-sm font-semibold text-emerald-800">
                  {showReported ? "Hide" : "Show"}
                </button>
              </div>
              {showReported && (
                <ul className="mt-3 space-y-2">
                  {reported.map((item) => (
                    <li key={item.id} className="rounded-lg border border-gray-100 p-3 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span><b>{formatNaira(item.sale.total)}</b> · {item.reason} · reported by {item.reportedBy} on {new Date(item.reportedAt).toLocaleString("en-NG")}</span>
                        <Link href={"/transactions/" + encodeURIComponent(item.sale.id)} className="font-semibold text-emerald-800">Open sale</Link>
                      </div>
                      <p className="mt-1 break-words text-xs leading-5 text-gray-600">{item.description}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
          {loading && <p className="mt-4 text-sm text-gray-500">Loading transactions...</p>}
          {/* Summary */}
          <div className="mt-[18px] grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4 lg:gap-5">
            <SummaryCard title="Total received" value={formatNaira(result?.summary.received ?? "0")} />

            <SummaryCard
              title="Successful"
              value={String(result?.summary.successful ?? 0)}
              valueClass="text-[#32651C]"
            />

            <SummaryCard title="Pending" value={String(result?.summary.pending ?? 0)} valueClass="text-[#8A4F05]" />

            <SummaryCard title="Failed" value={String(result?.summary.failed ?? 0)} valueClass="text-[#A42626]" />
          </div>

          {/* Transactions table */}
          <div className="mt-5 w-full overflow-x-auto rounded-[11px] border border-[#E0E3E8] bg-white">
            <table className="w-full min-w-[820px] border-collapse">
              <thead>
                <tr className="h-[47px] border-b border-[#E5E7EB]">
                  <th className="whitespace-nowrap px-4 text-left text-[11px] font-semibold text-[#687386] sm:px-[23px]">
                    CUSTOMER
                  </th>

                  <th className="whitespace-nowrap px-4 text-left text-[11px] font-semibold text-[#687386] sm:px-[23px]">
                    CASHIER
                  </th>

                  <th className="whitespace-nowrap px-4 text-left text-[11px] font-semibold text-[#687386] sm:px-[23px]">
                    CHANNEL
                  </th>

                  <th className="whitespace-nowrap px-4 text-left text-[11px] font-semibold text-[#687386] sm:px-[23px]">
                    ITEMS
                  </th>

                  <th className="whitespace-nowrap px-4 text-left text-[11px] font-semibold text-[#687386] sm:px-[23px]">
                    AMOUNT
                  </th>

                  <th className="whitespace-nowrap px-4 text-left text-[11px] font-semibold text-[#687386] sm:px-[23px]">
                    STATUS
                  </th>

                  <th className="whitespace-nowrap px-4 text-left text-[11px] font-semibold text-[#687386] sm:px-[23px]">
                    TIME
                  </th>
                </tr>
              </thead>

              <tbody>
                {transactions.map((transaction) => (
                  <tr
                    key={transaction.id}
                    className="h-[52px] border-b border-[#EEF0F3] last:border-0"
                  >
                    <td className="whitespace-nowrap px-4 text-[13px] sm:px-[23px]">
                      <Link
                        href={"/transactions/" + encodeURIComponent(transaction.id)}
                        aria-label={"View transaction: " + transaction.customerDisplay}
                        className="inline-flex items-center gap-1.5 rounded-md bg-[#EAF5F0] px-2.5 py-1.5 font-semibold text-[#0F6E56] underline decoration-[#0F6E56]/40 underline-offset-2 transition-colors hover:bg-[#D6EAE1] hover:text-[#174B3D] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F6E56]"
                      >
                        {transaction.customerDisplay}
                        <span aria-hidden="true" className="text-base leading-none">›</span>
                      </Link>
                    </td>

                    <td className="whitespace-nowrap px-4 text-[13px] text-[#536074] sm:px-[23px]">
                      {transaction.cashier}
                    </td>

                    <td className="whitespace-nowrap px-4 text-[13px] text-[#536074] sm:px-[23px]">
                      {transaction.channel}
                    </td>

                    <td className="whitespace-nowrap px-4 text-[13px] text-[#536074] sm:px-[23px]">
                      {transaction.items}
                    </td>

                    <td className="whitespace-nowrap px-4 text-[13px] font-bold text-[#182033] sm:px-[23px]">
                      {transaction.amount}
                    </td>

                    <td className="whitespace-nowrap px-4 sm:px-[23px]">
                      <StatusBadge status={transaction.status} />
                      {transaction.testMode && (
                        <span className="ml-2 inline-block rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-900">
                          Non-live
                        </span>
                      )}
                    </td>

                    <td className="whitespace-nowrap px-4 text-[13px] text-[#687386] sm:px-[23px]">
                      {transaction.time}
                    </td>
                  </tr>
                ))}
                {!loading && transactions.length === 0 && (
                  <tr><td colSpan={7} className="px-6 py-10 text-center text-sm text-gray-500">
                    No matching sales have been recorded.
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[13px] text-[#536074]">
            <p aria-live="polite">
              {total === 0 ? "No sales match these filters." :
                "Showing " + firstRow.toLocaleString("en-NG") + "–" + lastRow.toLocaleString("en-NG") +
                " of " + total.toLocaleString("en-NG") + " sales. The totals above cover all of them."}
            </p>
            <div className="flex items-center gap-2">
              <button type="button" disabled={loading || pageNumber <= 1} onClick={() => setPageNumber((value) => Math.max(1, value - 1))}
                className="rounded-[8px] border border-[#D4D9E0] bg-white px-4 py-2 font-semibold text-[#394355] disabled:opacity-40">
                Previous
              </button>
              <span>Page {pageNumber.toLocaleString("en-NG")} of {pages.toLocaleString("en-NG")}</span>
              <button type="button" disabled={loading || pageNumber >= pages} onClick={() => setPageNumber((value) => value + 1)}
                className="rounded-[8px] border border-[#D4D9E0] bg-white px-4 py-2 font-semibold text-[#394355] disabled:opacity-40">
                Next
              </button>
            </div>
          </div>

          <p className="mt-2 text-[11px] text-[#8A93A2] sm:hidden">
            ← Swipe horizontally to view all transaction details →
          </p>
        </section>
      </main>
    </div>
  );
}