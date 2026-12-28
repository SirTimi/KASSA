import { parseExpiryDate } from './low-stock-alerts';

// One spreadsheet row, checked and tidied. Kept free of database code so the
// rules can be tested on their own.
export type BulkProductRow = {
  name: string; sku: string; category: string; sellingPrice: string; costPrice: string | null;
  currentStock: number; lowStockThreshold: number; barcode: string | null; brand: string | null;
  unit: string | null; description: string | null; expiryDate: Date | null;
};

const money = /^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,2})?$/;
const text = (value: unknown): string => typeof value === 'string' ? value.trim()
  : typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
/** "1,500.00" and "₦1500" are how people type prices in a spreadsheet. */
const amount = (value: unknown): string => text(value).replace(/[₦,\s]/g, '');
function whole(value: unknown, fallback: number | null): number | null {
  const raw = text(value).replace(/,/g, '');
  if (raw === '') return fallback;
  if (!/^[0-9]{1,9}$/.test(raw)) return null;
  const parsed = Number(raw);
  return parsed <= 100_000_000 ? parsed : null;
}

/** Returns the tidy row, or the reason this row cannot be imported. */
export function checkBulkRow(input: Record<string, unknown>): { row: BulkProductRow } | { error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'This row could not be read.' };
  const name = text(input.name), sku = text(input.sku), category = text(input.category);
  if (!name) return { error: 'Product name is missing.' };
  if (name.length > 200) return { error: 'Product name is longer than 200 characters.' };
  if (!sku) return { error: 'SKU is missing.' };
  if (sku.length > 100) return { error: 'SKU is longer than 100 characters.' };
  if (!category) return { error: 'Category is missing.' };
  if (category.length > 120) return { error: 'Category is longer than 120 characters.' };
  const sellingPrice = amount(input.sellingPrice);
  if (!money.test(sellingPrice)) return { error: 'Selling price must be a number such as 2500 or 2500.50.' };
  const cost = amount(input.costPrice);
  if (cost && !money.test(cost)) return { error: 'Cost price must be a number such as 1800 or 1800.50, or empty.' };
  const currentStock = whole(input.currentStock, 0);
  if (currentStock === null) return { error: 'Stock must be a whole number from 0 to 100,000,000.' };
  const lowStockThreshold = whole(input.lowStockThreshold, 5);
  if (lowStockThreshold === null) return { error: 'Low-stock level must be a whole number from 0 to 100,000,000.' };
  const barcode = text(input.barcode), brand = text(input.brand), unit = text(input.unit), description = text(input.description);
  if (barcode.length > 100) return { error: 'Barcode is longer than 100 characters.' };
  if (brand.length > 120) return { error: 'Brand is longer than 120 characters.' };
  if (unit.length > 50) return { error: 'Unit is longer than 50 characters.' };
  if (description.length > 1000) return { error: 'Description is longer than 1,000 characters.' };
  const expiryText = text(input.expiryDate);
  const expiryDate = expiryText ? parseExpiryDate(expiryText) : null;
  if (expiryText && !expiryDate) return { error: 'Expiry date must be a real date written as YYYY-MM-DD.' };
  return { row: {
    name, sku, category, sellingPrice, costPrice: cost || null, currentStock, lowStockThreshold,
    barcode: barcode || null, brand: brand || null, unit: unit || null, description: description || null,
    expiryDate: expiryDate ?? null,
  } };
}
