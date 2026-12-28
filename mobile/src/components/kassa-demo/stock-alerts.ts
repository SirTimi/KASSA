// What needs the owner's attention in a branch: products at or below their
// low-stock level, and products that have expired or expire within 30 days.
export type StockAlerts = {
  lowStockCount: number; expiringCount: number;
  lowStock: { id: string; name: string; sku: string; stock: number; lowStockThreshold: number }[];
  expiring: { id: string; name: string; sku: string; expiryDate: string; stock: number; daysLeft: number }[];
};

export function stockAlertsPath(scope: { businessId: string; branchId: string }): string {
  return 'inventory/alerts?businessId=' + encodeURIComponent(scope.businessId) +
    '&branchId=' + encodeURIComponent(scope.branchId);
}

/** True for a real calendar date written as YYYY-MM-DD. */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00.000Z');
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

/** "Expired 3 days ago", "Expires today", "Expires in 12 days" or "Expires 14 Mar 2027". */
export function expiryLabel(date: string | null | undefined, now: number = Date.now()): string {
  if (!date || !isCalendarDate(date)) return '';
  const day = Date.parse(date + 'T00:00:00.000Z');
  const today = Date.parse(new Date(now).toISOString().slice(0, 10) + 'T00:00:00.000Z');
  const days = Math.round((day - today) / 86_400_000);
  if (days < 0) return 'Expired ' + (days === -1 ? 'yesterday' : -days + ' days ago');
  if (days === 0) return 'Expires today';
  if (days <= 30) return 'Expires in ' + days + (days === 1 ? ' day' : ' days');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const [year, month, dayOfMonth] = date.split('-').map(Number);
  return 'Expires ' + dayOfMonth + ' ' + months[month - 1] + ' ' + year;
}

/** One line for a banner, e.g. "3 products low on stock · 1 expiring". Empty when there is nothing to say. */
export function stockAlertSummary(alerts: Pick<StockAlerts, 'lowStockCount' | 'expiringCount'> | null): string {
  if (!alerts) return '';
  return [
    alerts.lowStockCount ? alerts.lowStockCount + (alerts.lowStockCount === 1 ? ' product' : ' products') + ' low on stock' : '',
    alerts.expiringCount ? alerts.expiringCount + ' expired or expiring soon' : '',
  ].filter(Boolean).join(' · ');
}
