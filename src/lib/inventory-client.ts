import { kassaPost } from "@/lib/kassa-client";

export type InventoryContext = {
  businessId: string;
  branchId: string;
  branchName: string;
  myRole: string;
};

export type InventoryProduct = {
  id: string;
  name: string;
  sku: string;
  barcode: string | null;
  brand: string | null;
  unit: string | null;
  description: string | null;
  archivedAt: string | null;
  categoryId: string | null;
  category: string;
  price: string;
  costPrice: string | null;
  stock: number;
  lowStockThreshold: number;
  /** Optional expiry date, YYYY-MM-DD. */
  expiryDate?: string | null;
  /** Changes whenever the product photo does; null when there is no photo. */
  imageVersion?: string | null;
  status: "In stock" | "Low stock" | "Out of stock";
};

export type InventoryAlerts = {
  lowStockCount: number; expiringCount: number;
  lowStock: { id: string; name: string; sku: string; stock: number; lowStockThreshold: number }[];
  expiring: { id: string; name: string; sku: string; expiryDate: string; stock: number; daysLeft: number }[];
};

/** Products that are low on stock, expired, or expiring within 30 days in the selected branch. */
export function getInventoryAlerts(context: Pick<InventoryContext, "businessId" | "branchId">): Promise<InventoryAlerts> {
  const query = new URLSearchParams({ businessId: context.businessId, branchId: context.branchId });
  return inventoryFetch<InventoryAlerts>("/api/inventory/alerts?" + query.toString());
}

/** "Expired 3 days ago", "Expires today", "Expires in 12 days" or "Expires 14 Mar 2027". */
export function expiryLabel(date: string | null | undefined, now: number = Date.now()): string {
  if (!date) return "";
  const day = Date.parse(date + "T00:00:00.000Z");
  if (!Number.isFinite(day)) return "";
  const today = Date.parse(new Date(now).toISOString().slice(0, 10) + "T00:00:00.000Z");
  const days = Math.round((day - today) / 86_400_000);
  if (days < 0) return "Expired " + (days === -1 ? "yesterday" : -days + " days ago");
  if (days === 0) return "Expires today";
  if (days <= 30) return "Expires in " + days + (days === 1 ? " day" : " days");
  return "Expires " + new Date(day).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export type InventoryCategory = {
  id: string;
  name: string;
  description: string | null;
  products: number;
  stockValue: string;
  status: "Active" | "Inactive";
};

type Membership = {
  id: string;
  myRole: string;
  branches: { id: string; name: string; isActive: boolean }[];
};

export async function inventoryFetch<T>(url: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store", credentials: "same-origin" });
  } catch {
    throw new Error("Cannot reach Kassa. Ensure your frontend and backend are running.");
  }
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const raw = data && typeof data === "object" && "message" in data
      ? (data as { message?: unknown }).message
      : null;
    const message = typeof raw === "string" ? raw
      : Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string").join(". ")
        : "Unable to load inventory.";
    throw new Error(message);
  }
  return data as T;
}

// A page's header, sidebar and body each ask which business and branch the
// person is in. Calls made within two seconds of each other share one request
// instead of sending the same question three or four times per page.
let recentMemberships: { at: number; request: Promise<Membership[]> } | null = null;
function membershipsOnce(): Promise<Membership[]> {
  const now = Date.now();
  if (recentMemberships && now - recentMemberships.at < 2000) return recentMemberships.request;
  const request = inventoryFetch<Membership[]>("/api/businesses/mine");
  recentMemberships = { at: now, request };
  // A failure is never reused: the next caller asks again.
  request.catch(() => { if (recentMemberships?.request === request) recentMemberships = null; });
  return request;
}

export async function getInventoryContext(): Promise<InventoryContext> {
  const memberships = await membershipsOnce();
  if (!Array.isArray(memberships) || memberships.length === 0) {
    throw new Error("You need to set up a business before managing inventory.");
  }
  const branches = memberships.flatMap((business) =>
    (business.branches ?? []).filter((branch) => branch.isActive)
      .map((branch) => ({ ...branch, businessId: business.id, myRole: business.myRole })),
  );
  if (!branches.length) throw new Error("Your business has no active branches.");

  const selectedId = typeof window === "undefined" ? "" : localStorage.getItem("selectedBranchId") ?? "";
  const selectedName = typeof window === "undefined" ? "" : (localStorage.getItem("selectedBranch") ?? "").trim().toLowerCase();
  const preferred = branches.find((branch) => branch.id === selectedId)
    ?? branches.find((branch) => branch.name.trim().toLowerCase() === selectedName)
    ?? branches[0];
  return {
    businessId: preferred.businessId,
    branchId: preferred.id,
    branchName: preferred.name,
    myRole: preferred.myRole,
  };
}

export function getInventoryProducts(context: InventoryContext, status: "active" | "archived" | "all" = "active") {
  const query = new URLSearchParams({ businessId: context.businessId, branchId: context.branchId, ...(status !== "active" ? { status } : {}) });
  return inventoryFetch<InventoryProduct[]>(`/api/inventory/products?${query}`);
}

export function getInventoryCategories(context: InventoryContext) {
  const query = new URLSearchParams({ businessId: context.businessId, branchId: context.branchId });
  return inventoryFetch<InventoryCategory[]>(`/api/inventory/categories?${query}`);
}

export function formatNaira(value: string | number): string {
  return `₦${Number(value).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
}

export { kassaPost };

export type ProductHistory = {
  movements: { id: string; delta: number; reason: string; reference: string | null; note: string | null; createdAt: string; by: string | null }[];
  priceChanges: { id: string; createdAt: string; oldSellingPrice: string; newSellingPrice: string; oldCostPrice: string | null; newCostPrice: string | null; by: string | null }[];
};
/** Who changed this product's stock and prices, newest first. */
export function getProductHistory(context: InventoryContext, productId: string) {
  const search = new URLSearchParams({ businessId: context.businessId, branchId: context.branchId });
  return inventoryFetch<ProductHistory>("/api/inventory/products/" + encodeURIComponent(productId) + "/history?" + search);
}

export async function assignProductBarcode(context: InventoryContext, productId: string, barcode: string) {
  let response: Response;
  try {
    response = await fetch("/api/inventory/products/" + encodeURIComponent(productId) + "/barcode", {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ businessId: context.businessId, branchId: context.branchId, barcode }),
    });
  } catch {
    throw new Error("Cannot reach Kassa. Check your connection.");
  }
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = data && typeof data === "object" && "message" in data
      ? (data as { message: unknown }).message : null;
    throw new Error(typeof message === "string" ? message :
      Array.isArray(message) ? message.join(". ") : "Unable to save product barcode");
  }
  return data as { id: string; name: string; sku: string; barcode: string | null };
}

export async function mutateInventoryProduct(context: InventoryContext, productId: string, action: "edit" | "archive" | "adjust-stock", data: Record<string, unknown>) {
  const path = "/api/inventory/products/" + encodeURIComponent(productId) + (action === "edit" ? "" : "/" + action);
  const response = await fetch(path, {
    method: action === "adjust-stock" ? "POST" : "PATCH",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...data, businessId: context.businessId, branchId: context.branchId }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = result?.message;
    throw new Error(typeof message === "string" ? message : Array.isArray(message) ? message.join(". ") : "Unable to save product changes.");
  }
  return result;
}
