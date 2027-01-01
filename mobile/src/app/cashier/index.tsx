import React, { useCallback, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { C, naira } from '@/components/kassa-demo/theme';
import { KScreen } from '@/components/kassa-demo/ui';
import { useKassaDemo } from '@/components/kassa-demo/store';
import { useKassaSession } from '@/components/kassa-demo/api';
import { canAccess } from '@/components/kassa-demo/access';
import { plansSoldInApp, profitNeedsPlan } from '@/components/kassa-demo/billing-rules';
import { expiryLabel, stockAlertSummary, stockAlertsPath, type StockAlerts } from '@/components/kassa-demo/stock-alerts';

// Plans are sold in the Android app only; the iPhone app shows the current plan and no way to buy.
const sellsPlans = plansSoldInApp(Platform.OS, process.env.EXPO_PUBLIC_KASSA_SELLS_PLANS);

type CashierDashboard = {
  scope: { businessId: string; branchId: string; timezone: string };
  today: { paidSales: number; amountReceived: string; testSales: number };
  recentSales: {
    id: string;
    reference: string;
    createdAt: string;
    status: string;
    total: string;
    itemCount: number;
    channel: string | null;
    testMode: boolean;
  }[];
};

function saleStatus(sale: CashierDashboard['recentSales'][number]): string {
  if (sale.status === 'PAID') return sale.testMode ? 'Non-live' : 'Paid';
  if (sale.status === 'PENDING_PAYMENT') return 'Pending';
  return sale.status.toLowerCase().replaceAll('_', ' ');
}


const quickActions = [
  { label: 'Scan product', route: '/cashier/scan-product', icon: { ios: 'barcode.viewfinder', android: 'barcode_scanner', web: 'barcode_scanner' } },
  { label: 'Find product', route: '/cashier/new-sale', icon: { ios: 'magnifyingglass', android: 'search', web: 'search' } },
  { label: 'Add product', route: '/cashier/add-product', icon: { ios: 'plus', android: 'add', web: 'add' } },
  { label: 'Transactions', route: '/cashier/transactions', icon: { ios: 'list.bullet.rectangle', android: 'receipt_long', web: 'receipt_long' } },
] as const;

export default function CashierHome() {
  const router = useRouter();
  const { count, refreshOfflineQueue } = useKassaDemo();
  const session = useKassaSession();
  const { scope, user } = session;
  const [dashboard, setDashboard] = useState<CashierDashboard | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [profit, setProfit] = useState<{ estimatedGrossProfit: string | null; missingCostUnits: number; expensesToday?: string | null; estimatedNetProfit?: string | null } | null>(null);
  const [profitError, setProfitError] = useState('');
  const financialAllowed = canAccess(scope, 'View financial overview');
  const canSell = canAccess(scope, 'Manage sales');
  const canViewTransactions = canAccess(scope, 'View transactions');
  const canAddProduct = canAccess(scope, 'Manage products & inventory');
  const isOwner = scope?.myRole === 'Owner';
  const [stockAlerts, setStockAlerts] = useState<StockAlerts | null>(null);
  const [plan, setPlan] = useState<{ status: 'ACTIVE' | 'EXPIRED' | 'NOT_ACTIVE'; planName: string | null; expiresAt: string | null } | null>(null);
  const go = (path: string) => router.push(path as Href);

  const refresh = useCallback(async (isCurrent: () => boolean = () => true) => {
    if (!scope) {
      setDashboard(null);
      setError('');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    setDashboard(null);
    try {
      const result = await session.request<CashierDashboard>(
        'sales/dashboard?businessId=' + encodeURIComponent(scope.businessId) +
        '&branchId=' + encodeURIComponent(scope.branchId)
      );
      if (!result || !result.today || !Array.isArray(result.recentSales) ||
          result.scope?.businessId !== scope.businessId ||
          result.scope?.branchId !== scope.branchId) {
        throw new Error('The dashboard response was invalid.');
      }
      if (isCurrent()) setDashboard(result);
    } catch (err) {
      if (isCurrent()) setError(err instanceof Error ? err.message : 'Unable to load the dashboard.');
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [scope, session]);

  const refreshProfit = useCallback(async (isCurrent: () => boolean = () => true) => {
    if (!scope || !financialAllowed) {
      setProfit(null); setProfitError('');
      return;
    }
    setProfit(null); setProfitError('');
    try {
      const data = await session.request<{ estimatedGrossProfit: string | null; missingCostUnits: number; expensesToday?: string | null; estimatedNetProfit?: string | null }>(
        'reports/profit-today?businessId=' + encodeURIComponent(scope.businessId) +
        '&branchId=' + encodeURIComponent(scope.branchId)
      );
      if (isCurrent()) setProfit(data);
    } catch (cause) {
      if (isCurrent()) setProfitError(cause instanceof Error ? cause.message : 'Profit estimate unavailable.');
    }
  }, [scope, financialAllowed, session]);

  const request = session.request;
  const businessId = scope?.businessId;
  // Refetch after each completed payment and whenever the cashier returns home.
  useFocusEffect(useCallback(() => {
    let active = true;
    if (isOwner && businessId) {
      // The plan line on the subscription card; the card still opens without it.
      request<{ subscription: { status: 'ACTIVE' | 'EXPIRED' | 'NOT_ACTIVE'; planName: string | null; expiresAt: string | null } }>(
        'billing/status?businessId=' + encodeURIComponent(businessId))
        .then(data => { if (active) setPlan(data.subscription ?? null); })
        .catch(() => { if (active) setPlan(null); });
    }
    if (scope && canAddProduct) {
      request<StockAlerts>(stockAlertsPath(scope))
        .then(data => { if (active) setStockAlerts(data); })
        .catch(() => { if (active) setStockAlerts(null); });
    }
    void refresh(() => active);
    void refreshProfit(() => active);
    void refreshOfflineQueue();
    return () => { active = false; };
  }, [refresh, refreshProfit, refreshOfflineQueue, isOwner, businessId, request, scope, canAddProduct]));

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const firstName = user?.fullName?.trim().split(/\s+/)[0] || 'Cashier';

  if (!scope) {
    return <KScreen showBrand={false} showPreviewLabel={false}>
      <Text style={s.greeting}>Welcome to KASSA</Text>
      <Text style={s.intro}>Sign in to view your branch dashboard, products and sales.</Text>
      <Pressable accessibilityRole="button" onPress={() => go('/login')} style={s.loginButton}>
        <Text style={s.loginButtonText}>Sign in to continue</Text>
      </Pressable>
    </KScreen>;
  }

  return (
    <KScreen showBrand={false} showPreviewLabel={false}>
      <Text style={s.greeting}>{greeting}, {firstName}</Text>
      <Text style={s.intro}>Ready to make today&apos;s sales quick and easy.</Text>

      {canAddProduct && !!stockAlertSummary(stockAlerts) && (
        <Pressable accessibilityRole="button" accessibilityLabel={'Stock alerts: ' + stockAlertSummary(stockAlerts) + '. Open inventory.'}
          onPress={() => go('/cashier/inventory')} style={s.stockAlert}>
          <SymbolView name={{ ios: 'exclamationmark.triangle', android: 'warning', web: 'warning' }} size={19} tintColor={C.orange} />
          <View style={{ flex: 1 }}>
            <Text style={s.stockAlertTitle}>{stockAlertSummary(stockAlerts)}</Text>
            <Text style={s.planNote} numberOfLines={2}>
              {[...(stockAlerts?.lowStock ?? []).slice(0, 3).map(item => item.name + ' (' + item.stock + ' left)'),
                ...(stockAlerts?.expiring ?? []).slice(0, 2).map(item => item.name + ' (' + expiryLabel(item.expiryDate).toLowerCase() + ')')].join(', ')}
            </Text>
          </View>
          <Text style={s.resumeArrow}>›</Text>
        </Pressable>
      )}

      <View style={s.sectionHeading}>
        <Text style={s.sectionTitle}>Today&apos;s Activity</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Refresh dashboard"
          onPress={() => { void refresh(); }}>
          <Text style={s.sampleTag}>{loading ? 'Loading…' : 'Refresh'}</Text>
        </Pressable>
      </View>
      <View style={s.activityRow}>
        <View style={s.activityCard}>
          <Text style={s.cardLabel}>My sales</Text>
          <View style={s.activityValueRow}>
            <Text style={s.activityNumber}>{dashboard?.today.paidSales ?? (loading ? '…' : '—')}</Text>
            <Text style={s.cardNote}>transactions</Text>
          </View>
        </View>
        <View style={s.activityCard}>
          <Text style={s.cardLabel}>Amount received</Text>
          <Text style={s.activityNumber}>
            {dashboard ? naira(Number(dashboard.today.amountReceived)) : loading ? '…' : '—'}
          </Text>
          <Text style={s.today}>Today</Text>
        </View>
      </View>

      {financialAllowed && profitNeedsPlan(profitError) && !sellsPlans ? (
        // iPhone: say that profit is not on the plan and nothing more. Plans are not sold there.
        <View style={s.profitCard}>
          <View style={{ flex: 1 }}>
            <Text style={s.cardLabel}>Estimated gross profit today</Text>
            <Text style={s.profitAmount}>Not on your plan</Text>
            <Text style={s.profitNote}>Gross profit is not included in this business&apos;s current plan.</Text>
          </View>
        </View>
      ) : financialAllowed && profitNeedsPlan(profitError) ? (
        // Profit is hidden only by the plan: say so, and take the owner straight to the plans.
        <Pressable accessibilityRole={isOwner ? 'button' : undefined} disabled={!isOwner}
          accessibilityLabel={isOwner ? 'See subscription plans to unlock gross profit' : undefined}
          onPress={() => router.push({ pathname: '/cashier/settings', params: { section: 'billing' } })}
          style={[s.profitCard, s.profitUpgrade]}>
          <View style={{ flex: 1 }}>
            <Text style={s.cardLabel}>Estimated gross profit today</Text>
            <Text style={s.profitAmount}>Premium feature</Text>
            <Text style={s.profitNote}>{isOwner ? 'Gross profit is part of the paid plans. Tap to see plans and subscribe.' :
              'Gross profit is part of the paid plans. Ask the business owner to subscribe.'}</Text>
          </View>
          {isOwner && <Text style={s.resumeArrow}>›</Text>}
        </Pressable>
      ) : financialAllowed && (
        <View style={s.profitCard}>
          <View style={{ flex: 1 }}>
            <Text style={s.cardLabel}>Estimated gross profit today</Text>
            <Text style={s.profitAmount}>
              {profitError ? 'Unavailable' : !profit ? 'Loading…' :
                profit.estimatedGrossProfit === null ? '—' : naira(Number(profit.estimatedGrossProfit))}
            </Text>
            <Text style={s.profitNote}>{profitError || (profit?.missingCostUnits ?
              `Excludes ${profit.missingCostUnits} ${profit.missingCostUnits === 1 ? 'unit' : 'units'} sold with no cost price` :
              'Based on the cost price at the time of each sale')}</Text>
            {typeof profit?.estimatedNetProfit === 'string' && !profitError && (
              <Text style={s.profitNote}>
                Net profit today: {naira(Number(profit.estimatedNetProfit))} after {naira(Number(profit.expensesToday ?? 0))} of expenses
              </Text>
            )}
          </View>
        </View>
      )}

      {error ? <View style={s.errorCard}>
        <Text style={s.errorText}>{error}</Text>
        <Pressable accessibilityRole="button" onPress={() => { void refresh(); }}>
          <Text style={s.retry}>Retry dashboard</Text>
        </Pressable>
      </View> : null}

      <Text style={[s.sectionTitle, s.actionsHeading]}>Quick Actions</Text>
      <View style={s.actionsRow}>
        {quickActions.filter(action =>
          action.label === 'Transactions' ? canViewTransactions :
          action.label === 'Add product' ? canAddProduct : canSell).map(action => (
          <Pressable
            key={action.label}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            style={s.quickAction}
            onPress={() => go(action.route)}
          >
            <View style={s.actionIcon}>
              <SymbolView name={action.icon} size={19} tintColor={C.green} />
            </View>
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}
              style={s.actionText}>{action.label}</Text>
          </Pressable>
        ))}
      </View>

      {count > 0 && (
        <Pressable onPress={() => go('/cashier/new-sale')} style={s.resumeSale}>
          <Text style={s.resumeText}>Resume current sale ({count} items)</Text>
          <Text style={s.resumeArrow}>›</Text>
        </Pressable>
      )}

      {isOwner && (
        <Pressable accessibilityRole="button" accessibilityLabel={sellsPlans ? 'View subscription plans' : 'View your plan'}
          onPress={() => router.push({ pathname: '/cashier/settings', params: { section: 'billing' } })} style={s.planCard}>
          <View style={s.actionIcon}>
            <SymbolView name={{ ios: 'creditcard', android: 'credit_card', web: 'credit_card' }} size={19} tintColor={C.green} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.planTitle}>{plan ? (plan.status === 'ACTIVE' ? plan.planName || 'Active subscription' : plan.status === 'EXPIRED' ? 'Subscription expired' : 'Free plan') : 'Subscription'}</Text>
            <Text style={s.planNote}>{plan?.status === 'ACTIVE' && plan.expiresAt
              ? (sellsPlans ? 'Renews or ends ' + new Date(plan.expiresAt).toLocaleDateString('en-NG') + ' · Manage plan'
                : 'Ends ' + new Date(plan.expiresAt).toLocaleDateString('en-NG'))
              : sellsPlans ? 'View plans and subscribe' : 'View your plan'}</Text>
          </View>
          <Text style={s.resumeArrow}>›</Text>
        </Pressable>
      )}

      <View style={[s.sectionHeading, s.recentHeading]}>
        <Text style={s.sectionTitle}>Recent Sales</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="View all sales"
          onPress={() => go('/cashier/sales')}
        >
          <Text style={s.viewAll}>View all</Text>
        </Pressable>
      </View>

      {dashboard?.recentSales.length === 0 &&
        <Text style={s.emptySales}>No transactions recorded for this branch yet.</Text>}
      {loading && !dashboard && <Text style={s.emptySales}>Loading recent sales…</Text>}
      {dashboard?.recentSales.map(sale => (
        <Pressable key={sale.id} accessibilityRole="button"
          accessibilityLabel={'Open sales history. Sale ' + sale.reference + ', ' + naira(Number(sale.total)) + ', ' + saleStatus(sale)}
          onPress={() => go('/cashier/sales')} style={s.recentCard}>
          <View style={s.recentTop}>
            <View style={s.saleBadge}>
              <Text style={s.saleBadgeText}>TX</Text>
            </View>
            <View style={s.recentDetails}>
              <Text style={s.recentName} numberOfLines={2}>Sale #{sale.reference.slice(-8).toUpperCase()}</Text>
              <Text style={s.recentMeta}>
                {sale.itemCount} {sale.itemCount === 1 ? 'item' : 'items'} • {new Date(sale.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
              </Text>
            </View>
          </View>
          <View style={s.recentAmountRow}>
            <Text style={s.recentAmount}>{naira(Number(sale.total))}</Text>
            <Text style={[s.paid, sale.status !== 'PAID' && { color: C.muted }]}>
              {saleStatus(sale)}
            </Text>
          </View>
        </Pressable>
      ))}

      <Pressable onPress={() => go('/cashier/switch-branch')} style={s.branchLink}>
        <Text style={s.branchText}>Current branch: {scope.branchName}</Text>
        <Text style={s.branchAction}>Switch ›</Text>
      </Pressable>
    </KScreen>
  );
}

const s = StyleSheet.create({
  stockAlert: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#FFF7E8', borderColor: '#F2D9A6', borderWidth: 1, borderRadius: 12, padding: 13, marginBottom: 18 },
  stockAlertTitle: { color: C.title, fontSize: 14, fontWeight: '800' },
  planCard: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.white, borderColor: C.border, borderWidth: 1, borderRadius: 12, padding: 13, marginTop: 14 },
  planTitle: { color: C.title, fontSize: 14, fontWeight: '800' },
  planNote: { color: C.muted, fontSize: 12, marginTop: 3 },
  greeting: { color: C.title, fontSize: 28, fontWeight: '800', letterSpacing: -0.45 },
  loginButton: { backgroundColor: C.green, borderRadius: 10, paddingVertical: 16, paddingHorizontal: 18, alignItems: 'center' },
  loginButtonText: { color: C.white, fontSize: 14, fontWeight: '800' },
  errorCard: { backgroundColor: C.white, borderColor: C.border, borderWidth: 1, borderRadius: 10, padding: 13, marginTop: 12 },
  errorText: { color: C.danger, fontSize: 14, lineHeight: 21 },
  retry: { color: C.green, fontSize: 14, fontWeight: '800', paddingTop: 10 },
  emptySales: { color: C.muted, fontSize: 14, paddingVertical: 16 },
  intro: { color: C.muted, fontSize: 14, marginTop: 5, marginBottom: 22 },
  profitCard: { backgroundColor: C.white, borderColor: C.border, borderWidth: 1, borderRadius: 12, marginTop: 12, paddingHorizontal: 17, paddingVertical: 16 },
  profitAmount: { color: C.green, fontSize: 23, fontWeight: '800', marginTop: 8 },
  profitNote: { color: C.muted, fontSize: 13, marginTop: 5 },
  profitUpgrade: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sectionHeading: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginTop: 24, marginBottom: 13,
  },
  sectionTitle: { color: C.title, fontSize: 20, fontWeight: '800' },
  sampleTag: { color: C.faint, fontSize: 14 },
  activityRow: { flexDirection: 'row', gap: 12 },
  activityCard: {
    flex: 1, backgroundColor: C.white, borderColor: C.border,
    borderWidth: 1, borderRadius: 12, paddingHorizontal: 12,
    paddingVertical: 18, minHeight: 94, justifyContent: 'center',
  },
  cardLabel: { color: C.muted, fontSize: 14 },
  activityValueRow: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 5, marginTop: 9 },
  activityNumber: { color: C.title, fontSize: 24, fontWeight: '800', marginTop: 8 },
  cardNote: { color: C.muted, fontSize: 14 },
  today: { color: C.green, fontSize: 14, marginTop: 6 },
  actionsHeading: { marginTop: 24, marginBottom: 13 },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  quickAction: {
    flexBasis: '48%', flexGrow: 1, minWidth: 0, minHeight: 99, backgroundColor: C.white, borderColor: C.border,
    borderWidth: 1, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 4,
    alignItems: 'center', justifyContent: 'center',
  },
  actionIcon: {
    width: 37, height: 37, borderRadius: 19, backgroundColor: C.mint,
    alignItems: 'center', justifyContent: 'center', marginBottom: 10,
  },
  actionText: { color: C.title, fontSize: 12, fontWeight: '700', textAlign: 'center', width: '100%' },
  recentHeading: { marginTop: 31 },
  viewAll: { color: C.green, fontSize: 14, fontWeight: '700' },
  recentCard: {
    borderWidth: 1, borderColor: C.border,
    backgroundColor: C.white, borderRadius: 11, paddingVertical: 14,
    paddingHorizontal: 14, marginBottom: 9,
  },
  recentTop: { flexDirection: 'row', alignItems: 'center', gap: 0 },
  saleBadge: { backgroundColor: C.mint, borderRadius: 23, width: 35, height: 35, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  saleBadgeText: { color: C.green, fontSize: 14, fontWeight: '800' },
  recentDetails: { flex: 1, minWidth: 0 },
  recentName: { color: C.title, fontWeight: '800', fontSize: 14 },
  recentMeta: { color: C.faint, fontSize: 14, marginTop: 4 },
  recentAmountRow: { alignSelf: 'stretch', marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderColor: C.border },
  recentAmount: { alignSelf: 'stretch', color: C.title, fontSize: 18, fontWeight: '800', textAlign: 'right', paddingRight: 4 },
  paid: { color: C.green, fontSize: 13, marginTop: 4, textAlign: 'right', paddingRight: 4 },
  resumeSale: { marginTop: 13, borderWidth: 1, borderColor: C.mintBorder, borderRadius: 11, backgroundColor: C.mint, padding: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  resumeText: { color: C.green, fontSize: 14, fontWeight: '800' },
  resumeArrow: { color: C.green, fontSize: 24 },
  branchLink: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 24, paddingVertical: 12 },
  branchText: { color: C.muted, fontSize: 14 },
  branchAction: { color: C.green, fontSize: 14, fontWeight: '700' },
});
