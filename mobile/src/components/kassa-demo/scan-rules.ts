// Rules for continuous barcode scanning that can be checked without a phone.

/** How long a code must be out of the camera's view before showing it again counts as a new scan. */
export const SAME_CODE_GAP_MS = 1500;

/**
 * One form for a scanned code. A 12-digit UPC-A is sometimes read as a 13-digit
 * EAN with a leading zero; both must be treated as the same barcode.
 */
export function scanKey(code: string): string {
  const value = code.trim().toLowerCase();
  return /^0[0-9]{12}$/.test(value) ? value.slice(1) : value;
}

/**
 * The camera reports a barcode many times a second for as long as it is in
 * view. The gate lets a code through once, then ignores it until it has been
 * out of view for `gapMs`. Showing the same item again after that is a
 * deliberate second scan. Each code is tracked on its own, so two barcodes in
 * view together are each counted once.
 */
export function createScanGate(gapMs: number = SAME_CODE_GAP_MS) {
  const lastSeen = new Map<string, number>();
  return {
    accept(code: string, now: number): boolean {
      const key = scanKey(code);
      if (!key) return false;
      const seen = lastSeen.get(key);
      lastSeen.set(key, now);
      if (lastSeen.size > 50) {
        for (const [other, at] of lastSeen) if (now - at > gapMs * 4) lastSeen.delete(other);
      }
      return seen === undefined || now - seen > gapMs;
    },
    /** Lets the code through on its next sighting, e.g. after the catalogue was refreshed for it. */
    forget(code: string): void { lastSeen.delete(scanKey(code)); },
  };
}

/** Products in the catalogue on this phone whose barcode or SKU matches the scanned code. */
export function findScanned<T extends { sku?: string | null; barcode?: string | null }>(catalog: T[], code: string): T[] {
  const key = scanKey(code);
  if (!key) return [];
  return catalog.filter(item =>
    (item.barcode ? scanKey(item.barcode) === key : false) || item.sku?.trim().toLowerCase() === code.trim().toLowerCase());
}
