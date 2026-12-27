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
  status: "In stock" | "Low stock" | "Out of stock";
};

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

export async function getInventoryContext(): Promise<InventoryContext> {
  const memberships = await inventoryFetch<Membership[]>("/api/businesses/mine");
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
