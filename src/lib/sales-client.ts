import { inventoryFetch, kassaPost, type InventoryContext, type InventoryProduct } from "@/lib/inventory-client";

export type PaymentMethod = "CASH" | "BANK_TRANSFER" | "POS" | "CARD" | "USSD" | "WALLET";
export type SaleDraft = {
  businessId: string;
  branchId: string;
  clientRequestId: string;
  channel: PaymentMethod;
  customerId?: string;
  items: { productId: string; quantity: number }[];
};

export type SavedSale = {
  id: string;
  reference: string;
  businessId: string;
  branchId: string;
  status: "DRAFT" | "PENDING_PAYMENT" | "PAID" | "CANCELLED" | "REFUNDED" | "PARTIALLY_REFUNDED" | "NEEDS_REVIEW";
  /** Set while an offline sale waits for the owner: why it was held. */
  review?: { heldAt: string | null; reasons: { code: string; message: string; productId?: string }[] } | null;
  subtotal: string;
  discount: string;
  total: string;
  currency: string;
  createdAt: string;
  cashier: string;
  customerId: string | null;
  customer: string;
  items: {
    id: string;
    productId: string;
    name: string;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
  }[];
  payments: {
    id: string;
    reference: string;
    channel: PaymentMethod;
    status: "PENDING" | "SUCCEEDED" | "FAILED" | "REFUNDED" | "CANCELLED";
    confirmedAt: string | null;
    provider?: string | null;
    providerReference?: string | null;
  }[];
};

export function listSales(context: InventoryContext): Promise<SavedSale[]> {
  const search = new URLSearchParams({ businessId: context.businessId, branchId: context.branchId });
  return inventoryFetch<SavedSale[]>("/api/sales?" + search);
}
export function getSale(id: string): Promise<SavedSale> {
  return inventoryFetch<SavedSale>("/api/sales/" + encodeURIComponent(id));
}
export function createSale(draft: SaleDraft): Promise<SavedSale> {
  return kassaPost<SavedSale>("/api/sales", draft);
}
export function confirmCash(id: string): Promise<SavedSale> {
  return kassaPost<SavedSale>("/api/sales/" + encodeURIComponent(id) + "/confirm-cash", {
    cashReceived: true,
  });
}

/** One-tap staff attestation; never described as independent bank verification. */
export function confirmMerchantPayment(id: string, bankAccountId?: string): Promise<SavedSale> {
  return kassaPost<SavedSale>("/api/sales/" + encodeURIComponent(id) + "/confirm-merchant-payment", {
    confirmedReceived: true,
    ...(bankAccountId ? { bankAccountId } : {}),
  });
}

/** Abandon a sale that was never paid. Stock is not affected. */
export function cancelSale(id: string, reason?: string): Promise<SavedSale> {
  return kassaPost<SavedSale>("/api/sales/" + encodeURIComponent(id) + "/cancel", {
    ...(reason?.trim() ? { reason: reason.trim() } : {}),
  });
}

/** Record a full refund. KASSA does not move money; the business returns it. */
export function refundSale(id: string, reason: string, restock: boolean): Promise<SavedSale> {
  return kassaPost<SavedSale>("/api/sales/" + encodeURIComponent(id) + "/refund", {
    reason: reason.trim(), restock,
  });
}

/** Offline sales held because they did not match the live catalogue, oldest first. */
export function listReviewQueue(context: Pick<InventoryContext, "businessId" | "branchId">): Promise<SavedSale[]> {
  const search = new URLSearchParams({ businessId: context.businessId, branchId: context.branchId });
  return inventoryFetch<SavedSale[]>("/api/sales/review-queue?" + search);
}

/** Owner only. Approve books the sale at the price collected; reject cancels it. */
export function reviewOfflineSale(id: string, decision: "APPROVE" | "REJECT", note?: string): Promise<SavedSale> {
  return kassaPost<SavedSale>("/api/sales/" + encodeURIComponent(id) + "/review", {
    decision, ...(note?.trim() ? { note: note.trim() } : {}),
  });
}

export type CheckoutReceivingAccount = {
  id: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
  isDefault: boolean;
};

export function listReceivingAccounts(context: Pick<InventoryContext, "businessId" | "branchId">): Promise<CheckoutReceivingAccount[]> {
  const query = new URLSearchParams({ businessId: context.businessId, branchId: context.branchId });
  return inventoryFetch<CheckoutReceivingAccount[]>("/api/sales/receiving-accounts?" + query);
}

export type PaymentVerificationStatus = {
  status: "NOT_CONNECTED" | "STAFF_CONFIRMED" | "HISTORICAL_TEST" | "PAID";
  saleStatus: string;
  paymentStatus: string;
  independentlyVerified: boolean;
  detail: string;
};

export function getPaymentVerificationStatus(saleId: string): Promise<PaymentVerificationStatus> {
  return inventoryFetch<PaymentVerificationStatus>("/api/sales/" + encodeURIComponent(saleId) + "/verification-status");
}
export function saleStatusLabel(status: SavedSale["status"]) {
  if (status === "PAID") return "Success";
  if (status === "PENDING_PAYMENT" || status === "DRAFT") return "Pending";
  if (status === "NEEDS_REVIEW") return "Needs review";
  return status === "CANCELLED" ? "Cancelled" : status === "REFUNDED" ? "Refunded" : "Partial refund";
}

export function listCheckoutProducts(context: InventoryContext): Promise<InventoryProduct[]> {
  const search = new URLSearchParams({
    businessId: context.businessId,
    branchId: context.branchId,
  });
  return inventoryFetch<InventoryProduct[]>("/api/sales/catalog?" + search.toString());
}
