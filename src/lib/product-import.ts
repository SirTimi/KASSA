import { parseCsv, toCsv } from "@/lib/csv";

// Turns an uploaded spreadsheet (saved as CSV) into product rows for the bulk
// upload, and builds the template and the error report.

export const IMPORT_MAX_ROWS = 5000;
export const IMPORT_BATCH = 100;

export type ImportField = "name" | "sku" | "category" | "sellingPrice" | "costPrice" | "currentStock"
  | "lowStockThreshold" | "barcode" | "brand" | "unit" | "expiryDate" | "description";
export type ImportRow = Record<ImportField, string>;
export type ParsedRow = { line: number; values: ImportRow; problem: string };

const columns: { field: ImportField; title: string; aliases: string[] }[] = [
  { field: "name", title: "Product name", aliases: ["name", "product", "productname", "item", "itemname"] },
  { field: "sku", title: "SKU", aliases: ["sku", "productcode", "code", "itemcode"] },
  { field: "category", title: "Category", aliases: ["category", "group", "department"] },
  { field: "sellingPrice", title: "Selling price", aliases: ["sellingprice", "price", "saleprice", "unitprice"] },
  { field: "costPrice", title: "Cost price", aliases: ["costprice", "cost", "purchaseprice", "buyingprice"] },
  { field: "currentStock", title: "Stock", aliases: ["stock", "currentstock", "quantity", "qty", "openingstock"] },
  { field: "lowStockThreshold", title: "Low-stock level", aliases: ["lowstocklevel", "lowstockthreshold", "lowstock", "reorderlevel", "alertlevel"] },
  { field: "barcode", title: "Barcode", aliases: ["barcode", "gtin", "ean", "upc"] },
  { field: "brand", title: "Brand", aliases: ["brand", "manufacturer"] },
  { field: "unit", title: "Unit", aliases: ["unit", "uom", "pack"] },
  { field: "expiryDate", title: "Expiry date", aliases: ["expirydate", "expiry", "expires", "expirationdate", "bestbefore"] },
  { field: "description", title: "Description", aliases: ["description", "notes", "details"] },
];
export const importColumns = columns.map(({ field, title }) => ({ field, title }));
const required: ImportField[] = ["name", "sku", "category", "sellingPrice"];
const headerKey = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

/** 31/03/2027 and 31-3-2027 (day first) become 2027-03-31; anything else is passed on for the server to judge. */
export function normaliseDate(value: string): string {
  const text = value.trim();
  const dayFirst = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  if (dayFirst) return dayFirst[3] + "-" + dayFirst[2].padStart(2, "0") + "-" + dayFirst[1].padStart(2, "0");
  return text;
}

/** The quick checks worth making before upload. The server checks every row again. */
function problemWith(values: ImportRow): string {
  if (!values.name) return "Product name is missing.";
  if (!values.sku) return "SKU is missing.";
  if (!values.category) return "Category is missing.";
  const price = values.sellingPrice.replace(/[₦,\s]/g, "");
  if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(price)) return "Selling price must be a number such as 2500 or 2500.50.";
  return "";
}

export type ParsedImport =
  | { ok: false; message: string }
  | { ok: true; rows: ParsedRow[]; ignoredColumns: string[] };

export function parseProductImport(text: string): ParsedImport {
  const table = parseCsv(text);
  if (table.length < 2) return { ok: false, message: "The file has no product rows. Keep the heading row and add one product per row under it." };
  const header = table[0].map(headerKey);
  const position = new Map<ImportField, number>();
  const ignoredColumns: string[] = [];
  header.forEach((key, index) => {
    const match = columns.find((column) => column.aliases.includes(key));
    if (match && !position.has(match.field)) position.set(match.field, index);
    else if (key) ignoredColumns.push(table[0][index].trim());
  });
  const missing = required.filter((field) => !position.has(field));
  if (missing.length) {
    return { ok: false, message: "The heading row is missing: " +
      missing.map((field) => columns.find((column) => column.field === field)!.title).join(", ") +
      ". Download the template to see the headings KASSA expects." };
  }
  if (table.length - 1 > IMPORT_MAX_ROWS) {
    return { ok: false, message: "This file has " + (table.length - 1).toLocaleString("en-NG") + " rows. Upload at most " +
      IMPORT_MAX_ROWS.toLocaleString("en-NG") + " at a time." };
  }
  const rows = table.slice(1).map((cells, index) => {
    const values = Object.fromEntries(columns.map(({ field }) => {
      const at = position.get(field);
      const value = at === undefined ? "" : (cells[at] ?? "").trim();
      return [field, field === "expiryDate" ? normaliseDate(value) : value];
    })) as ImportRow;
    // +2: the heading is line 1 of the file and people count from 1.
    return { line: index + 2, values, problem: problemWith(values) };
  });
  return { ok: true, rows, ignoredColumns };
}

export function importTemplate(): string {
  return toCsv([
    columns.map((column) => column.title),
    ["Peak Milk 400g", "MILK-400", "Dairy", "4500", "3900", "48", "10", "5000112637922", "Peak", "Tin", "2027-08-31", "Full cream powdered milk"],
    ["Bic Biro (blue)", "BIRO-BLUE", "Stationery", "150", "90", "500", "50", "", "Bic", "Piece", "", ""],
  ]);
}

export function errorReport(failures: { line: number; sku: string; name: string; reason: string }[]): string {
  return toCsv([["Row in file", "SKU", "Product name", "Why it was not added"],
    ...failures.map((failure) => [failure.line, failure.sku, failure.name, failure.reason])]);
}
