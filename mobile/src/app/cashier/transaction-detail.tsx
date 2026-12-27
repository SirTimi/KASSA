import React, { useCallback, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useLocalSearchParams, useFocusEffect, useRouter } from 'expo-router';
import { useKassaSession, type CheckoutSale } from '@/components/kassa-demo/api';
import { C } from '@/components/kassa-demo/theme';
import { canAccess } from '@/components/kassa-demo/access';
import { KScreen, KCard } from '@/components/kassa-demo/ui';
import { InlineNotice, ListHeading, RecordRow, ScreenHeading, SmallAction, StatusChip, money } from '@/components/kassa-demo/business-ui';

export default function TransactionDetail() {
  const params = useLocalSearchParams<{ saleId?: string }>();
  const router = useRouter();
  const session = useKassaSession();
  const saleId = typeof params.saleId === 'string' ? params.saleId : '';
  const [sale, setSale] = useState<CheckoutSale | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async (isCurrent: () => boolean = () => true) => {
    if (!saleId) { setError('Missing transaction ID.'); setLoading(false); return; }
    if (isCurrent()) setLoading(true);
    try {
      const record = await session.request<CheckoutSale>('sales/' + encodeURIComponent(saleId));
      if (isCurrent()) { setSale(record); setError(''); }
    } catch (cause) {
      if (isCurrent()) { setSale(null); setError(cause instanceof Error ? cause.message : 'Cannot load transaction.'); }
    } finally { if (isCurrent()) setLoading(false); }
  }, [saleId, session]);
  useFocusEffect(useCallback(() => {
    let alive = true;
    void reload(() => alive);
    return () => { alive = false; };
  }, [reload]));
  const paid = sale?.status === 'PAID' && sale.payments.some(item => item.status === 'SUCCEEDED');
  const failed = sale?.payments.some(item => item.status === 'FAILED') ?? false;
  const refunded = sale?.status === 'REFUNDED';
  const cancelled = sale?.status === 'CANCELLED';
  const pending = sale?.status === 'PENDING_PAYMENT';
  const held = sale?.status === 'NEEDS_REVIEW';
  const isOwner = session.scope?.myRole === 'Owner';
  const [reviewNote, setReviewNote] = useState('');
  const testPayment = sale?.payments.some(item => item.provider === 'PAYSTACK_TEST') ?? false;
  // Buttons follow the role as a hint only; the server enforces every rule.
  const mayCancel = canAccess(session.scope, 'Manage sales');
  const mayRefund = canAccess(session.scope, 'Refund sales');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [refunding, setRefunding] = useState(false);
  const [reason, setReason] = useState('');
  const [restock, setRestock] = useState(true);
  const act = async (path: string, body: object, done: string, failure: string) => {
    if (!sale || busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      setSale(await session.request<CheckoutSale>('sales/' + encodeURIComponent(sale.id) + '/' + path, body, 'POST'));
      setRefunding(false); setReason('');
      setNotice(done);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : failure);
    } finally { setBusy(false); }
  };
  const cancelSale = () => Alert.alert('Cancel this unpaid sale?', 'It cannot be reopened. Stock is not affected.', [
    { text: 'Keep sale', style: 'cancel' },
    { text: 'Cancel sale', style: 'destructive', onPress: () => {
      void act('cancel', {}, 'Sale cancelled. Stock was not affected.', 'Unable to cancel this sale.');
    } },
  ]);
  const decide = (decision: 'APPROVE' | 'REJECT') => Alert.alert(
    decision === 'APPROVE' ? 'Approve this sale?' : 'Reject this sale?',
    decision === 'APPROVE'
      ? 'It will be recorded at ' + money(sale?.total ?? '0') + ', count as revenue, and stock will be deducted. This is final.'
      : 'It will be cancelled and cannot be approved later.', [
      { text: 'Go back', style: 'cancel' },
      { text: decision === 'APPROVE' ? 'Approve' : 'Reject', style: decision === 'APPROVE' ? 'default' : 'destructive', onPress: () => {
        void act('review', { decision, ...(reviewNote.trim() ? { note: reviewNote.trim() } : {}) },
          decision === 'APPROVE' ? 'Sale approved at the price collected. It now counts as revenue and stock was deducted.'
            : 'Sale rejected. It is cancelled, counts as no revenue and no stock moved.',
          'Unable to save this decision.');
      } },
    ]);
  const submitRefund = () => {
    if (!reason.trim()) { setError('Enter the reason for this refund.'); return; }
    void act('refund', { reason: reason.trim(), restock },
      restock ? 'Refund recorded and the items were returned to stock. Return the money to the customer.'
        : 'Refund recorded. Stock was left unchanged. Return the money to the customer.',
      'Unable to record this refund.');
  };
  return <KScreen showBrand={false} showPreviewLabel={false}>
    <ScreenHeading title="Transaction details" right={<SmallAction label="Back" secondary onPress={() => router.back()}/>}/>
    {loading && <Text style={s.message}>Loading transaction…</Text>}
    {!!error && <InlineNotice text={error} warning/>}
    {!!notice && <InlineNotice text={notice}/>}
    {!!sale && <>
      <KCard>
        <Text style={s.ref}>{sale.reference}</Text>
        <Text style={s.small}>{new Date(sale.createdAt).toLocaleString('en-NG')}</Text>
        <View style={s.status}><StatusChip
          label={paid ? 'Successful' : refunded ? 'Refunded' : cancelled ? 'Cancelled' : failed ? 'Failed' : held ? 'Needs review' : 'Pending'}
          color={paid ? 'green' : refunded || cancelled || failed ? 'red' : 'orange'}/></View>
        <Text style={s.total}>{money(sale.total)}</Text>
        {Number(sale.discount ?? 0) > 0 && <Text style={s.small}>Subtotal: {money(sale.subtotal)} · Discount: −{money(sale.discount ?? '0')}</Text>}
        {!!sale.customer && sale.customer !== 'Walk-in customer' &&
          sale.customer !== 'Customer details unavailable' &&
          <Text style={s.small}>Customer: {sale.customer}</Text>}
        {sale.cashier ? <Text style={s.small}>Cashier: {sale.cashier}</Text> : null}
      </KCard>
      <ListHeading title="Products"/>
      {sale.items.map(item => <RecordRow key={item.id} title={item.name}
        subtitle={item.quantity + ' × ' + money(item.unitPrice)}
        amount={money(item.lineTotal)}/>)}
      <ListHeading title="Payment status"/>
      {sale.payments.map((payment, index) =>
        <RecordRow key={index} title={payment.channel.replaceAll('_', ' ')}
          subtitle={payment.confirmedAt ? new Date(payment.confirmedAt).toLocaleString('en-NG') : 'Awaiting confirmation'}
          status={payment.status} tone={payment.status === 'SUCCEEDED' ? 'green'
            : ['FAILED', 'REFUNDED', 'CANCELLED'].includes(payment.status) ? 'red' : 'orange'}/>
      )}
      {paid ? <SmallAction label="Open verified receipt" onPress={() => router.push({
        pathname: '/cashier/receipt', params: { saleId: sale.id },
      })}/> : refunded ? <InlineNotice text="This sale was refunded and no longer counts as revenue."/>
        : cancelled ? <InlineNotice text="This sale was cancelled and does not count as revenue."/>
        : held ? <KCard>
          <Text style={s.ref}>Held for the owner&apos;s review</Text>
          <Text style={s.small}>This sale was collected without internet and did not match the records when it was uploaded. It is not counted as revenue and no stock has moved.</Text>
          {(sale.review?.reasons ?? []).map((item, index) => <Text key={index} style={s.small}>• {item.message}</Text>)}
          {isOwner ? <>
            <TextInput style={s.input} accessibilityLabel="Review note" placeholder="Note (optional)"
              placeholderTextColor={C.faint} value={reviewNote} onChangeText={setReviewNote} maxLength={300} editable={!busy}/>
            <View style={s.actions}>
              <SmallAction label="Reject sale" secondary disabled={busy} onPress={() => decide('REJECT')}/>
              <SmallAction label={busy ? 'Saving…' : 'Approve ' + money(sale.total)} disabled={busy} onPress={() => decide('APPROVE')}/>
            </View>
          </> : <Text style={s.small}>Only the business owner can approve or reject it.</Text>}
        </KCard>
        : <InlineNotice warning text="Payment is not confirmed. Do not release goods or issue a verified receipt until payment is confirmed."/>}
      {pending && mayCancel && <SmallAction label={busy ? 'Working…' : 'Cancel sale'} secondary disabled={busy} onPress={cancelSale}/>}
      {paid && mayRefund && !testPayment && !refunding &&
        <SmallAction label="Refund sale" secondary disabled={busy} onPress={() => { setRefunding(true); setNotice(''); }}/>}
      {paid && refunding && <KCard>
        <Text style={s.ref}>Refund {money(sale.total)}</Text>
        <Text style={s.small}>This records a full refund and removes the sale from revenue. KASSA does not move money: return the payment to the customer yourself. A refund cannot be undone.</Text>
        <TextInput style={s.input} accessibilityLabel="Refund reason" placeholder="Reason, for example: wrong item sold"
          placeholderTextColor={C.faint} value={reason} onChangeText={setReason} maxLength={300} editable={!busy}/>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: restock }} disabled={busy}
          onPress={() => setRestock(value => !value)} style={s.check}>
          <Text style={s.checkBox}>{restock ? '☑' : '☐'}</Text>
          <Text style={s.checkText}>Return the items to stock. Untick if the goods are damaged or were not returned.</Text>
        </Pressable>
        <View style={s.actions}>
          <SmallAction label="Keep sale" secondary disabled={busy} onPress={() => setRefunding(false)}/>
          <SmallAction label={busy ? 'Recording…' : 'Record refund'} disabled={busy} onPress={submitRefund}/>
        </View>
      </KCard>}
      <Pressable accessibilityRole="button" onPress={() => { void reload(); }} style={s.refresh}>
        <Text style={s.refreshText}>Refresh transaction</Text>
      </Pressable>
    </>}
  </KScreen>;
}

const s = StyleSheet.create({
  ref: { fontSize: 16, fontWeight: '800', color: C.title },
  small: { fontSize: 13, lineHeight: 20, color: C.muted, marginTop: 7 },
  status: { alignItems: 'flex-start', marginTop: 15 },
  total: { fontSize: 28, fontWeight: '800', color: C.green, marginTop: 14 },
  message: { fontSize: 14, color: C.muted, marginVertical: 13 },
  refresh: { alignSelf: 'center', padding: 14, marginTop: 20 },
  input: { borderWidth: 1, borderColor: C.border, borderRadius: 9, padding: 12, fontSize: 14, color: C.title, marginTop: 14 },
  check: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginTop: 14 },
  checkBox: { fontSize: 20, color: C.green },
  checkText: { flex: 1, fontSize: 13, lineHeight: 19, color: C.muted },
  actions: { flexDirection: 'row', gap: 10, marginTop: 16 },
  refreshText: { color: C.green, fontWeight: '800', fontSize: 14 },
});
