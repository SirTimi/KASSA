import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { KScreen, KCard, KButton } from '@/components/kassa-demo/ui';
import { useKassaSession } from '@/components/kassa-demo/api';
import { C } from '@/components/kassa-demo/theme';

type BillingSummary = {
  featureRestrictionsEnabled: boolean;
  entitlement: { tier: string; maxBranches: number; maxStaff: number; features: { customers: boolean; reports: boolean; grossProfit: boolean; dataExport: boolean } };
  subscription: { status: 'ACTIVE' | 'EXPIRED' | 'NOT_ACTIVE'; planName: string | null; expiresAt: string | null };
};

// This is a read-only onboarding summary. No alternative payment links,
// checkout controls or client-side granting of subscription entitlements.
export default function SubscriptionSummary() {
  const router = useRouter();
  const session = useKassaSession();
  const scope = session.scope;
  const request = session.request;
  const [result, setResult] = useState<BillingSummary | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useFocusEffect(useCallback(() => {
    let active = true;
    setResult(null); setError(''); setLoading(true);
    if (!scope || scope.myRole !== 'Owner') {
      setLoading(false); setError('Sign in as the business owner to view your subscription.');
      return;
    }
    void request<BillingSummary>('billing/status?businessId=' + encodeURIComponent(scope.businessId))
      .then(data => { if (active) setResult(data); })
      .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'Could not load your plan.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [scope, request]));

  return <KScreen nav={false} showBrand loginSizedBrand>
    <View style={s.icon}><SymbolView name={{ ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }} size={30} tintColor={C.green}/></View>
    <Text style={s.title}>Your business is ready.</Text>
    <Text style={s.description}>Here is the current subscription for your business. Your available features and capacity are determined by KASSA&apos;s server.</Text>
    {loading && <Text style={s.description}>Checking your plan…</Text>}
    {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
    {result && <KCard>
      <Text style={s.label}>CURRENT PLAN</Text>
      <Text style={s.plan}>{result.subscription.status === 'ACTIVE' ? result.subscription.planName || 'Active subscription' : 'Free'}</Text>
      <Text style={s.detail}>{result.entitlement.maxBranches} branch(es) · {result.entitlement.maxStaff} staff account(s), excluding owner</Text>
      {!!result.subscription.expiresAt && result.subscription.status === 'ACTIVE' && <Text style={s.detail}>Expires {new Date(result.subscription.expiresAt).toLocaleDateString('en-NG')}</Text>}
      <Text style={s.detail}>{result.featureRestrictionsEnabled ? 'Your plan limits apply to business operations.' : 'Plan restrictions are not currently enforced.'}</Text>
      <Text style={s.detail}>Customer management: {result.entitlement.features.customers ? 'Included' : 'Not included'}</Text>
      <Text style={s.detail}>Reports and gross profit: {result.entitlement.features.reports && result.entitlement.features.grossProfit ? 'Included' : 'Not included'}</Text>
      <Text style={s.detail}>Data export: {result.entitlement.features.dataExport ? 'Included' : 'Not included'}</Text>
    </KCard>}
    <KButton text={scope ? 'Continue to dashboard' : 'Back to login'} onPress={() => router.replace(scope ? '/cashier' : '/login')}/>
  </KScreen>;
}
const s = StyleSheet.create({
  icon: { backgroundColor: C.mint, width: 56, height: 56, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  title: { color: C.title, fontSize: 28, fontWeight: '800' },
  description: { color: C.muted, fontSize: 14, lineHeight: 22, marginTop: 10, marginBottom: 20 },
  error: { color: C.danger, fontSize: 14, lineHeight: 21, marginBottom: 16 },
  label: { color: C.green, fontSize: 12, fontWeight: '800', letterSpacing: 0.4 },
  plan: { color: C.title, fontWeight: '800', fontSize: 25, marginTop: 10, marginBottom: 10 },
  detail: { color: C.text, fontSize: 14, lineHeight: 22, marginTop: 5 },
});
