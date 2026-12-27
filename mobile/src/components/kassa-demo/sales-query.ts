// Turns the filters on the transaction screens into the query the server
// understands, so searching and filtering cover every sale in the branch and
// not only the ones already on the phone.
export type SalesPeriod = 'Today' | 'Last 7 days' | 'All time';
export type SalesStatus = 'All statuses' | 'Successful' | 'Pending' | 'Failed';
export const salesPeriods: SalesPeriod[] = ['Today', 'Last 7 days', 'All time'];
export const salesStatuses: SalesStatus[] = ['All statuses', 'Successful', 'Pending', 'Failed'];
export type SalesFilters = { period: SalesPeriod; status: SalesStatus; channel: string; search: string };
export const SALES_PAGE_SIZE = 50;

const statusCodes: Record<string, string> = { Successful: 'SUCCESS', Pending: 'PENDING', Failed: 'FAILED' };
const channelCodes: Record<string, string> = {
  Cash: 'CASH', Transfer: 'BANK_TRANSFER', 'Bank transfer': 'BANK_TRANSFER',
  POS: 'POS', Card: 'CARD', USSD: 'USSD', Wallet: 'WALLET',
};

/** The calendar day in Lagos, as YYYY-MM-DD. */
export function lagosDay(input: string | number | Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(input));
  const value = (name: string) => parts.find(part => part.type === name)?.value ?? '00';
  return value('year') + '-' + value('month') + '-' + value('day');
}

export function salesPageQuery(
  scope: { businessId: string; branchId: string }, filters: SalesFilters, page: number, now: number = Date.now(),
): string {
  const pairs: [string, string][] = [
    ['businessId', scope.businessId], ['branchId', scope.branchId],
    ['page', String(page)], ['pageSize', String(SALES_PAGE_SIZE)],
  ];
  if (filters.period === 'Today') pairs.push(['from', lagosDay(now)], ['to', lagosDay(now)]);
  // Today and the six days before it.
  if (filters.period === 'Last 7 days') pairs.push(['from', lagosDay(now - 6 * 86400000)], ['to', lagosDay(now)]);
  const status = statusCodes[filters.status];
  if (status) pairs.push(['status', status]);
  const channel = channelCodes[filters.channel];
  if (channel) pairs.push(['channel', channel]);
  const search = filters.search.trim().slice(0, 80);
  if (search) pairs.push(['q', search]);
  return pairs.map(([key, value]) => key + '=' + encodeURIComponent(value)).join('&');
}
