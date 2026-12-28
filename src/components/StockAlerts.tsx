"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { expiryLabel, getInventoryAlerts, getInventoryContext, type InventoryAlerts } from "@/lib/inventory-client";

/** Dashboard notice: products that are low on stock, expired or expiring soon in the selected branch. */
export default function StockAlerts() {
  const [alerts, setAlerts] = useState<InventoryAlerts | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;
    const load = () => {
      getInventoryContext().then((context) => getInventoryAlerts(context))
        .then((result) => { if (live) setAlerts(result); })
        .catch(() => { if (live) setAlerts(null); });
    };
    const first = setTimeout(load, 0);
    window.addEventListener("branchChanged", load);
    return () => { live = false; clearTimeout(first); window.removeEventListener("branchChanged", load); };
  }, []);

  if (!alerts || (!alerts.lowStockCount && !alerts.expiringCount)) return null;
  const parts = [
    alerts.lowStockCount ? alerts.lowStockCount + (alerts.lowStockCount === 1 ? " product is" : " products are") + " low on stock" : "",
    alerts.expiringCount ? alerts.expiringCount + (alerts.expiringCount === 1 ? " product has" : " products have") + " expired or will within 30 days" : "",
  ].filter(Boolean);

  return (
    <section aria-label="Stock alerts" className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-amber-900">{parts.join(" · ")}</p>
        <div className="flex gap-4 text-sm font-semibold">
          <button type="button" onClick={() => setOpen((value) => !value)} className="text-amber-900 underline">{open ? "Hide" : "Show"}</button>
          <Link href="/products" className="text-emerald-800">Open products</Link>
        </div>
      </div>
      {open && (
        <ul className="mt-3 grid gap-1.5 text-sm text-amber-950 sm:grid-cols-2">
          {alerts.lowStock.map((item) => (
            <li key={"low-" + item.id}>{item.name}: {item.stock <= 0 ? "out of stock" : item.stock + " left"} (alert level {item.lowStockThreshold})</li>
          ))}
          {alerts.expiring.map((item) => (
            <li key={"exp-" + item.id}>{item.name}: {expiryLabel(item.expiryDate).toLowerCase()}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
