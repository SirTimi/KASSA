import React, { useCallback, useMemo, useState } from 'react';
import { usePagedSales, useSettledText } from '@/components/kassa-demo/paged-sales';
import { lagosDay, salesPeriods, salesStatuses, type SalesPeriod, type SalesStatus } from '@/components/kassa-demo/sales-query';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Print from 'expo-print';
import { useFocusEffect, useRouter } from 'expo-router';
import { useKassaSession, type CheckoutSale } from '@/components/kassa-demo/api';
import { getOfflineSales, type OfflineCashRecord, stillOnDevice } from '@/components/kassa-demo/offline-cash';
import { useKassaConnectivity } from '@/components/kassa-demo/connectivity';
import { KScreen } from '@/components/kassa-demo/ui';
import { C } from '@/components/kassa-demo/theme';
import { DropdownFilter } from '@/components/kassa-demo/dropdown-filter';
import {
  ScreenHeading, MetricGrid, ListHeading, SmallAction,
  RecordRow, InlineNotice, money,
} from '@/components/kassa-demo/business-ui';

type Period = SalesPeriod;
type Status = SalesStatus;
const periods = salesPeriods;
const statuses = salesStatuses;
type ReportedSale = {
  id: string; reason: string; description: string; reportedAt: string; reportedBy: string;
  sale: { id: string; reference: string; total: string; status: string; createdAt: string };
};
const channels = ['All payments', 'Cash', 'Transfer', 'POS', 'Card', 'USSD', 'Wallet'];

function isTest(sale: CheckoutSale): boolean {
  return sale.payments.some(payment => payment.provider === 'PAYSTACK_TEST');
}
function state(sale: CheckoutSale): 'Successful' | 'Pending' | 'Failed' {
  if (sale.status === 'PAID' && sale.payments.some(payment => payment.status === 'SUCCEEDED')) return 'Successful';
  if (sale.payments.some(payment => payment.status === 'FAILED') || sale.status === 'FAILED') return 'Failed';
  return 'Pending';
}
function channelLabel(raw?: string): string {
  return ({ BANK_TRANSFER: 'Transfer', CASH: 'Cash', POS: 'POS', CARD: 'Card',
    USSD: 'USSD', WALLET: 'Wallet' } as Record<string, string>)[raw ?? ''] ?? 'Unknown';
}
function method(sale: CheckoutSale): string {
  return channelLabel(sale.payments[0]?.channel);
}
/** Show the actual payment channel if this sale has no recorded customer. */
function transactionLabel(sale: CheckoutSale): string {
  const name = sale.customer?.trim();
  if (name && !/^(walk-in customer|customer details unavailable)$/i.test(name)) return name;
  const channel = method(sale);
  return channel === 'Transfer' ? 'Bank transfer'
    : channel === 'Unknown' ? 'Customer details unavailable' : channel;
}
// Used for the sales still waiting on this phone; saved sales are filtered by the server.
function matchesDate(date: string, period: Period): boolean {
  if (period === 'All time') return true;
  const time = Date.parse(date);
  if (!Number.isFinite(time)) return false;
  if (period === 'Today') return lagosDay(date) === lagosDay(new Date());
  return lagosDay(date) >= lagosDay(Date.now() - 6 * 86400000);
}
function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[char] ?? char);
}

export default function Transactions() {
  const session = useKassaSession();
  const router = useRouter();
  const { disconnected } = useKassaConnectivity();
  const { scope, user } = session;
  const [local, setLocal] = useState<OfflineCashRecord[]>([]);
  const [reported, setReported] = useState<ReportedSale[]>([]);
  const [showReported, setShowReported] = useState(false);
  const [period, setPeriod] = useState<Period>('Today');
  const [status, setStatus] = useState<Status>('All statuses');
  const [channel, setChannel] = useState('All payments');
  const [search, setSearch] = useState('');
  const [queueError, setQueueError] = useState('');
  // Search, filters and totals are worked out by the server over every sale in
  // the branch; older sales are added a page at a time.
  const settledSearch = useSettledText(search);
  const paged = usePagedSales(session.request, scope, { period, status, channel, search: settledSearch });
  const { load: loadSales, clear: clearSales, loading } = paged;
  const error = queueError || paged.error;
  const request = session.request;

  const refresh = useCallback(async (alive: () => boolean = () => true) => {
    if (!scope || !user) return;
    if (alive()) setQueueError('');
    try {
      const saved = await getOfflineSales({ userId: user.id, businessId: scope.businessId, branchId: scope.branchId });
      if (alive()) setLocal(saved.filter(item => stillOnDevice(item.status)));
    } catch {
      if (alive()) setQueueError('Cannot read the offline queue on this device.');
    }
    if (disconnected) {
      if (alive()) { clearSales(); setReported([]); }
      return;
    }
    // Problems staff reported to Kassa support, so the business sees them too.
    request<ReportedSale[]>('sales/disputes?businessId=' + encodeURIComponent(scope.businessId) +
      '&branchId=' + encodeURIComponent(scope.branchId))
      .then(items => { if (alive()) setReported(Array.isArray(items) ? items : []); })
      .catch(() => { if (alive()) setReported([]); });
    await loadSales(alive);
  }, [scope, user, disconnected, request, loadSales, clearSales]);

  useFocusEffect(useCallback(() => {
    let alive = true;
    void refresh(() => alive);
    return () => { alive = false; };
  }, [refresh]));

  const visible = useMemo(() => paged.sales.filter(sale => !isTest(sale)), [paged.sales]);
  const localVisible = local.filter(item => matchesDate(item.recordedAt, period) &&
    (!search.trim() || [item.customerName ?? '', item.id, ...item.items.map(row => row.name)]
      .some(value => value.toLowerCase().includes(search.trim().toLowerCase()))) &&
    (status === 'All statuses' || status === 'Pending') &&
    (channel === 'All payments' || ({ CASH: 'Cash', BANK_TRANSFER: 'Transfer', POS: 'POS', CARD: 'Card' } as Record<string,string>)[item.channel] === channel));
  const failed = paged.summary?.failed ?? 0;
  const branchCount = session.scopes.filter(item => item.businessId === scope?.businessId).length;
  const exportRecent = async () => {
    // Include only transactions matching the current filters, with offline entries
    // explicitly marked as unconfirmed/queued rather than completed payments.
    const rows = [
      ...visible.map(sale => [
        sale.reference, new Date(sale.createdAt).toLocaleString('en-NG'),
        sale.customer?.trim() ?? '', sale.cashier ?? '', method(sale), state(sale), money(sale.total),
      ]),
      ...localVisible.map(item => [
        item.id, new Date(item.recordedAt).toLocaleString('en-NG'),
        item.customerName ?? '', '', channelLabel(item.channel) + ' (offline)',
        item.status === 'REVIEW' ? 'Needs review' : 'Queued',
        money(item.total),
      ]),
    ];
    if (!rows.length) return;
    const headings = ['Reference', 'Date', 'Customer', 'Cashier', 'Payment', 'Status', 'Amount'];
    const html = '<!DOCTYPE html><html><head><meta charset="utf-8"/>' +
      '<style>body{font-family:Arial,sans-serif;color:#172923;margin:25px}' +
      'h1{font-size:22px;color:#0F6E56}p{font-size:12px;color:#52645D}' +
      'table{width:100%;border-collapse:collapse;font-size:10px;table-layout:fixed}' +
      'th,td{padding:9px 6px;border:1px solid #DCE7E2;word-wrap:break-word;text-align:left}' +
      'th{background:#EAF5F0}tr{page-break-inside:avoid}</style></head><body>' +
      '<h1>Kassa — Transactions</h1>' +
      '<p>Branch: ' + escapeHtml(scope?.branchName ?? '') + '</p>' +
      '<p>Filters: ' + escapeHtml([period, status, channel, search ? 'Search: ' + search : ''].filter(Boolean).join(' · ')) + '</p>' +
      '<p>Exported from the ' + visible.length + ' of ' + paged.total + ' matching transactions loaded on this device. ' +
      'Queued or review-required offline sales are not confirmed online payments.</p>' +
      '<table><thead><tr>' + headings.map(item => '<th>' + escapeHtml(item) + '</th>').join('') +
      '</tr></thead><tbody>' + rows.map(row =>
        '<tr>' + row.map(value => '<td>' + escapeHtml(String(value)) + '</td>').join('') + '</tr>').join('') +
      '</tbody></table></body></html>';
    try {
      // Android supports "Save as PDF" in the system print destination picker.
      await Print.printAsync({ html });
    } catch {
      Alert.alert('Export unavailable', 'Could not open the system PDF save/print screen.');
    }
  };

  return <KScreen showBrand={false} showPreviewLabel={false}>
    <ScreenHeading title="Transactions" subtitle={scope?.branchName ?? 'Select your branch'}
      right={<SmallAction label="Refresh" secondary onPress={() => { void refresh(); }} disabled={loading}/>} />
    <View style={s.filterRow}>
      <DropdownFilter label="Payment channel" value={channel} options={channels} onChange={setChannel}/>
      <DropdownFilter label="Payment status" value={status} options={statuses}
        onChange={next => setStatus(next as Status)}/>
      <DropdownFilter label="Date range" value={period} options={periods}
        onChange={next => setPeriod(next as Period)}/>
    </View>
    <View style={s.searchExportRow}>
      <TextInput
        accessibilityLabel="Search customer or reference"
        autoCapitalize="none" autoCorrect={false}
        value={search} onChangeText={setSearch}
        placeholder="Search customer or reference" placeholderTextColor={C.faint}
        style={s.searchInput}
      />
      <SmallAction label="Export" onPress={() => { void exportRecent(); }}
        disabled={loading || (!visible.length && !localVisible.length)}/>
    </View>
    <MetricGrid items={[
      { label: 'Total received', value: money(paged.summary?.received ?? 0), note: 'Confirmed sales matching these filters' },
      { label: 'Successful', value: String(paged.summary?.successful ?? 0), note: 'Confirmed paid sales' },
      { label: 'Failed payments', value: String(failed), note: 'Needs attention', alert: failed > 0 },
      { label: 'Branches active', value: String(branchCount), note: 'Your accessible branches' },
    ]}/>
    {disconnected && <InlineNotice text="Connect internet to sync sales" warning/>}
    {!!localVisible.length && <>
      <ListHeading title="Waiting to sync" onPress={() => router.push('/cashier/offline-sales')}
        action="Review"/>
      {localVisible.map(item => <RecordRow key={item.id} title={item.customerName || item.items[0]?.name || 'Offline sale'}
        subtitle={item.channel.replaceAll('_', ' ') + ' · ' + new Date(item.recordedAt).toLocaleString('en-NG')}
        amount={money(item.total)} status={item.status === 'REVIEW' ? 'Needs review' : 'Queued'}
        tone="orange" onPress={() => router.push({ pathname: '/cashier/offline-receipt', params: { id: item.id } })}/>)}
    </>}
    {reported.length > 0 && <>
      <ListHeading title={reported.length + (reported.length === 1 ? ' sale' : ' sales') + ' reported to support'}
        action={showReported ? 'Hide' : 'Show'} onPress={() => setShowReported(value => !value)}/>
      {showReported && reported.map(item => <RecordRow key={item.id} title={item.reason}
        subtitle={'Reported by ' + item.reportedBy + ' · ' + new Date(item.reportedAt).toLocaleString('en-NG')}
        detail={item.description} amount={money(item.sale.total)} tone="orange" status="Reported"
        onPress={() => router.push({ pathname: '/cashier/transaction-detail', params: { saleId: item.sale.id } })}/>)}
    </>}
    <ListHeading title="Transactions" action="New sale"
      onPress={() => router.push('/cashier/new-sale')}/>
    {loading && <Text style={s.info}>Loading transactions…</Text>}
    {!!error && <InlineNotice text={error} warning/>}
    {!loading && !disconnected && !error && visible.length === 0 && <InlineNotice text="No transactions match these filters."/>}
    {visible.map(sale => {
      const current = state(sale);
      const count = sale.items.reduce((sum, item) => sum + item.quantity, 0);
      return <RecordRow key={sale.id} title={transactionLabel(sale)}
        subtitle={method(sale) + ' · ' + new Date(sale.createdAt).toLocaleString('en-NG') +
          ' · ' + count + (count === 1 ? ' item' : ' items')}
        detail={'Cashier: ' + (sale.cashier ?? 'Not assigned')}
        amount={money(sale.total)} status={current}
        tone={current === 'Successful' ? 'green' : current === 'Failed' ? 'red' : 'orange'}
        onPress={() => router.push({ pathname: '/cashier/transaction-detail', params: { saleId: sale.id } })}/>;
    })}
    {visible.length > 0 && <Text style={s.count}>Showing {visible.length} of {paged.total}</Text>}
    {paged.hasMore && <SmallAction secondary disabled={paged.loadingMore}
      label={paged.loadingMore ? 'Loading…' : 'Load older transactions'} onPress={paged.loadMore}/>}
    <Text style={s.footer}>Tap a row for transaction details and receipt options.</Text>
  </KScreen>;
}

const s = StyleSheet.create({
  filterRow: { flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 14 },
  searchExportRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 },
  searchInput: { flex: 1, minWidth: 0, minHeight: 44, borderWidth: 1, borderColor: C.border,
    backgroundColor: C.white, borderRadius: 9, paddingHorizontal: 12, fontSize: 13, color: C.title },
  info: { color: C.muted, fontSize: 14, marginVertical: 16 },
  count: { color: C.muted, fontSize: 12, textAlign: 'center', marginVertical: 12 },
  footer: { color: C.faint, fontSize: 12, textAlign: 'center', marginTop: 23 },
});
