import React, { useCallback, useMemo, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { usePagedSales, useSettledText } from '@/components/kassa-demo/paged-sales';
import { salesPeriods, salesStatuses, type SalesPeriod, type SalesStatus } from '@/components/kassa-demo/sales-query';
import { useFocusEffect, useRouter } from 'expo-router';
import { useKassaSession, type CheckoutSale } from '@/components/kassa-demo/api';
import { KScreen } from '@/components/kassa-demo/ui';
import { C } from '@/components/kassa-demo/theme';
import { DropdownFilter } from '@/components/kassa-demo/dropdown-filter';
import {
  ScreenHeading, MetricGrid, ListHeading, RecordRow, SearchBox, SmallAction,
  InlineNotice, money,
} from '@/components/kassa-demo/business-ui';

type Period = SalesPeriod;
type Status = SalesStatus;
const periods = salesPeriods;
const statuses = salesStatuses;
type SavedCustomer = { id: string; fullName: string; phone: string | null; purchases: number; lastPurchase: string | null };
const channels = ['All payments', 'Cash', 'Bank transfer', 'POS', 'Card', 'USSD', 'Wallet'];

function paymentChannel(sale: CheckoutSale): string {
  const channel = sale.payments[0]?.channel;
  const labels: Record<string, string> = {
    CASH: 'Cash', BANK_TRANSFER: 'Bank transfer', POS: 'POS', CARD: 'Card',
    USSD: 'USSD', WALLET: 'Wallet',
  };
  return labels[channel ?? ''] ?? 'Unknown';
}
function customerName(sale: CheckoutSale): string | null {
  const name = sale.customer?.trim();
  return name && !/^(walk-in customer|customer details unavailable)$/i.test(name) ? name : null;
}
function paymentStatus(sale: CheckoutSale): Exclude<Status, 'All statuses'> {
  if (sale.status === 'PAID' && sale.payments.some(item => item.status === 'SUCCEEDED')) return 'Successful';
  if (sale.status === 'FAILED' || sale.payments.some(item => item.status === 'FAILED')) return 'Failed';
  return 'Pending';
}
export default function Customers() {
  const session = useKassaSession();
  const router = useRouter();
  const scope = session.scope;
  const [saved, setSaved] = useState<SavedCustomer[]>([]);
  const [showSaved, setShowSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [savedError, setSavedError] = useState('');
  const [channel, setChannel] = useState('All payments');
  const [status, setStatus] = useState<Status>('All statuses');
  const [period, setPeriod] = useState<Period>('Last 7 days');
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  // Filters and search are applied by the server across every sale in the
  // branch; older sales are added a page at a time.
  const settledQuery = useSettledText(query);
  const paged = usePagedSales(session.request, scope, { period, status, channel, search: settledQuery });
  const { load: loadSales, loading } = paged;
  const error = scope ? paged.error : 'Select a branch to view transaction-linked customers.';
  const request = session.request;

  const reload = useCallback(async (stillMounted: () => boolean = () => true) => {
    if (!scope) return;
    // The saved customer records of the business (not tied to one branch).
    request<SavedCustomer[]>('customers?businessId=' + encodeURIComponent(scope.businessId))
      .then(list => { if (stillMounted()) { setSaved(Array.isArray(list) ? list : []); setSavedError(''); } })
      .catch(cause => {
        if (stillMounted()) { setSaved([]); setSavedError(cause instanceof Error ? cause.message : 'Cannot load saved customers.'); }
      });
    await loadSales(stillMounted);
  }, [scope, request, loadSales]);

  function confirmDelete(customer: SavedCustomer) {
    if (busy) return;
    Alert.alert('Delete ' + customer.fullName + '?',
      'Their past sales stay on record with their name on each receipt. This cannot be undone.',
      [{ text: 'Keep', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => { void remove(customer); } }]);
  }
  async function remove(customer: SavedCustomer) {
    if (!scope || busy) return;
    setBusy(true); setSavedError('');
    try {
      await request('customers/' + encodeURIComponent(customer.id) + '?businessId=' + encodeURIComponent(scope.businessId), undefined, 'DELETE');
      setSaved(list => list.filter(item => item.id !== customer.id));
    } catch (cause) {
      setSavedError(cause instanceof Error ? cause.message : 'Could not delete this customer.');
    } finally { setBusy(false); }
  }

  useFocusEffect(useCallback(() => {
    let active = true;
    void reload(() => active);
    return () => { active = false; };
  }, [reload]));

  const filtered = useMemo(() => paged.sales.filter(sale =>
    !sale.payments.some(payment => payment.provider === 'PAYSTACK_TEST')), [paged.sales]);

  const named = filtered.filter(sale => customerName(sale) != null).length;
  const unnamed = filtered.length - named;
  const paid = paged.summary?.successful ?? 0;

  return <KScreen showBrand={false} showPreviewLabel={false}>
    <ScreenHeading title="Customers" subtitle="Customer information available from recorded transactions"
      right={<SmallAction label="Refresh" secondary disabled={loading}
        onPress={() => { void reload(); }}/>} />
    <View style={s.filters}>
      <DropdownFilter label="Payment channel" value={channel} options={channels} onChange={setChannel}/>
      <DropdownFilter label="Payment status" value={status} options={statuses}
        onChange={next => setStatus(next as Status)}/>
      <DropdownFilter label="Date range" value={period} options={periods}
        onChange={next => setPeriod(next as Period)}/>
    </View>
    <SearchBox value={query} onChangeText={setQuery} placeholder="Search customer or transaction reference"/>
    <MetricGrid items={[
      { label: 'Transactions', value: String(paged.total), note: 'Matching these filters' },
      { label: 'Customer name available', value: String(named), note: 'Among the ' + filtered.length + ' loaded' },
      { label: 'Customer details unavailable', value: String(unnamed), note: 'Payment method shown instead' },
      { label: 'Successful payments', value: String(paid), note: 'Confirmed sales matching these filters' },
    ]}/>
    <InlineNotice text="KASSA shows customer details only when the transaction supplies them. Bank transfer or POS labels are payment methods, not verified customer identities."/>
    {(saved.length > 0 || !!savedError) && <>
      <ListHeading title={'Saved customers (' + saved.length + ')'} action={showSaved ? 'Hide' : 'Show'}
        onPress={() => setShowSaved(value => !value)}/>
      {!!savedError && <InlineNotice warning text={savedError}/>}
      {showSaved && saved.map(customer => <RecordRow key={customer.id} title={customer.fullName}
        subtitle={(customer.phone || 'No phone number') + ' · ' + customer.purchases + (customer.purchases === 1 ? ' paid sale' : ' paid sales')}
        detail={busy ? 'Working…' : 'Tap to delete this customer record'}
        onPress={() => confirmDelete(customer)}/>)}
    </>}
    {loading && <Text style={s.loading}>Loading customer transactions…</Text>}
    {!!error && <InlineNotice warning text={error}/>}
    <ListHeading title="Customer transaction history" action={showAll ? 'Show less' : 'View all'}
      onPress={() => setShowAll(value => !value)}/>
    {!loading && !error && !filtered.length && <InlineNotice text="No transactions match these filters."/>}
    {(showAll ? filtered : filtered.slice(0, 12)).map(sale => {
      const name = customerName(sale);
      const payment = paymentChannel(sale);
      const state = paymentStatus(sale);
      const displayName = name ?? (payment === 'Unknown' ? 'Customer details unavailable' : payment);
      return <RecordRow key={sale.id} title={displayName}
        subtitle={payment + ' · ' + new Date(sale.createdAt).toLocaleString('en-NG')}
        detail={'Reference: ' + sale.reference}
        amount={money(sale.total)} status={state}
        tone={state === 'Successful' ? 'green' : state === 'Failed' ? 'red' : 'orange'}
        onPress={() => router.push({ pathname: '/cashier/transaction-detail', params: { saleId: sale.id } })}/>;
    })}
    {showAll && paged.hasMore && <SmallAction secondary disabled={paged.loadingMore}
      label={paged.loadingMore ? 'Loading…' : 'Load older transactions'} onPress={paged.loadMore}/>}
    <Text style={s.footer}>
      Showing {showAll ? filtered.length : Math.min(12, filtered.length)} of {paged.total} transactions for this branch.
    </Text>
  </KScreen>;
}

const s = StyleSheet.create({
  filters: { flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 14 },
  loading: { fontSize: 14, color: C.muted, paddingVertical: 12 },
  footer: { color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 18 },
});
