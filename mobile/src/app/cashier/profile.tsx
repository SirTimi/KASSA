import React, { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useKassaDemo } from '@/components/kassa-demo/store';
import { useKassaSession, type CheckoutSale } from '@/components/kassa-demo/api';
import { canAccess } from '@/components/kassa-demo/access';
import { getOfflineSales, stillOnDevice } from '@/components/kassa-demo/offline-cash';
import { C, naira } from '@/components/kassa-demo/theme';
import { KScreen } from '@/components/kassa-demo/ui';
import { openLegalPage } from '@/components/kassa-demo/legal';

const accountLinks = [
  { title: 'Switch branch', route: '/cashier/switch-branch', icon: { ios: 'building.2', android: 'store', web: 'store' } },
  { title: 'My details', route: '/cashier/edit-profile', icon: { ios: 'person.text.rectangle', android: 'badge', web: 'badge' } },
  { title: 'Change Password', route: '/cashier/change-password', icon: { ios: 'person.crop.circle', android: 'account_circle', web: 'account_circle' } },
] as const;

// Additional business pages belong beneath the Profile tab, not in a
// hamburger menu or a separate More tab. Each item respects role access.
const businessLinks = [
  { title: 'Transactions', route: '/cashier/transactions',
    permission: 'View transactions',
    icon: { ios: 'list.bullet.rectangle', android: 'receipt_long', web: 'receipt_long' } },
  { title: 'Expenses', route: '/cashier/expenses',
    permission: 'Owner',
    icon: { ios: 'creditcard', android: 'payments', web: 'payments' } },
  { title: 'Reports & Analytics', route: '/cashier/reports',
    permission: 'View reports & analytics',
    icon: { ios: 'chart.bar', android: 'bar_chart', web: 'bar_chart' } },
  { title: 'Staff & Branches', route: '/cashier/staff-branches',
    permission: 'Manage staff & branches',
    icon: { ios: 'person.3', android: 'groups', web: 'groups' } },
  { title: 'Business settings', route: '/cashier/settings',
    permission: 'Manage business settings',
    icon: { ios: 'gearshape', android: 'settings', web: 'settings' } },
  { title: 'Products & Inventory', route: '/cashier/inventory',
    permission: 'Manage products & inventory',
    icon: { ios: 'square.on.square', android: 'inventory_2', web: 'inventory_2' } },
] as const;

export default function Profile() {
  const { user, scope } = useKassaSession();
  return <ProfileContent key={JSON.stringify([user?.id, scope?.businessId, scope?.branchId, scope?.myRole, scope?.myPermissions])}/>;
}

function ProfileContent() {
  const router = useRouter();
  const session = useKassaSession();
  const store = useKassaDemo();
  const [notifications, setNotifications] = useState(false);
  const [today, setToday] = useState<{ amount: number; count: number } | null>(null);
  const [salesError, setSalesError] = useState('');

  useEffect(() => {
    const scope = session.scope;
    if (!scope || !canAccess(scope, 'Manage sales')) return;
    let active = true;
    void session.request<CheckoutSale[]>('sales/mine?businessId=' + encodeURIComponent(scope.businessId) +
      '&branchId=' + encodeURIComponent(scope.branchId)).then(sales => {
      if (!active) return;
      const date = new Date().toDateString();
      const todaysPaid = sales.filter(s => s.status === 'PAID' && s.createdAt &&
        new Date(s.createdAt).toDateString() === date &&
        !s.payments.some(p => p.provider === 'PAYSTACK_TEST'));
      setToday({ count: todaysPaid.length, amount: todaysPaid.reduce((sum, s) => sum + Number(s.total), 0) });
      setSalesError('');
    }).catch(() => {
      if (active) { setToday(null); setSalesError('Sales summary unavailable'); }
    });
    return () => { active = false; };
  }, [session]);

  const businessTools = businessLinks.filter(link =>
    link.permission === 'Owner'
      ? session.scope?.myRole === 'Owner'
      : canAccess(session.scope, link.permission));
  const userName = session.user?.fullName || 'Cashier';
  const initials = userName.split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0].toUpperCase()).join('');
  const logout = async () => {
    const complete = () => {
      store.beginNewSale();
      void session.signOut().finally(() => router.replace('/login'));
    };
    let warning = store.pendingSale
      ? 'A payment is pending. Recover or verify it after signing in again.'
      : 'You will need to sign in online again to continue.';
    if (session.user && session.scope) {
      try {
        const local = await getOfflineSales({
          userId: session.user.id,
          businessId: session.scope.businessId,
          branchId: session.scope.branchId,
        });
        const unsynced = local.filter(sale => stillOnDevice(sale.status));
        if (unsynced.length) {
          warning = unsynced.length + ' offline cash sale(s) are NOT synced. They remain on this phone. ' +
            'Sign in again with the same account to recover them. Do not uninstall or clear app data.';
        }
      } catch {
        warning += ' KASSA could not check the offline sale queue on this phone.';
      }
    }
    Alert.alert('Log out?', warning, [
      { text: 'Stay signed in', style: 'cancel' },
      { text: 'Log out', style: 'destructive', onPress: complete },
    ]);
  };

  return <KScreen showBrand={false} showPreviewLabel={false}>
    <Text style={s.heading}>Profile</Text>
    <Text style={s.subtitle}>Account &amp; Settings</Text>

    <View style={s.profileCard}>
      <View style={s.profileRow}>
        <View style={s.avatar}><Text style={s.initials}>{initials}</Text></View>
        <View style={{ flex: 1 }}>
          <Text style={s.name}>{userName}</Text>
          <Text style={s.role}>{session.scope?.myRole ?? 'Account'} • {session.scope?.branchName ?? 'No branch selected'}</Text>
          <Text style={s.activeText}>● Signed in</Text>
        </View>
      </View>
      {today && <Text style={s.summary}>Today: {naira(today.amount)} across {today.count} recorded sales</Text>}
      {salesError && <Text style={s.summary}>{salesError}</Text>}
    </View>

    {businessTools.length > 0 && <>
      <Text style={s.groupLabel}>BUSINESS & TOOLS</Text>
      <View style={s.group}>
        {businessTools.map(item => <Pressable key={item.route}
          accessibilityRole="button" accessibilityLabel={item.title}
          onPress={() => router.push(item.route)} style={s.row}>
          <View style={s.iconBubble}>
            <SymbolView name={item.icon} tintColor={C.green} size={18}/>
          </View>
          <Text style={s.rowText}>{item.title}</Text>
          <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
            size={17} tintColor={C.faint}/>
        </Pressable>)}
      </View>
    </>}

    <Text style={s.groupLabel}>ACCOUNT</Text>
    <View style={s.group}>
      {accountLinks.map(item => <Pressable
        accessibilityRole="button" key={item.route} style={s.row}
        onPress={() => router.push(item.route)}
      >
        <View style={s.iconBubble}><SymbolView name={item.icon} tintColor={C.green} size={18} /></View>
        <Text style={s.rowText}>{item.title}</Text>
        <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} size={17} tintColor={C.faint} />
      </Pressable>)}
      <View style={s.row}>
        <View style={s.iconBubble}>
          <SymbolView name={{ ios: 'bell', android: 'notifications', web: 'notifications' }} size={18} tintColor={C.green} />
        </View>
        <Text style={s.rowText}>Notifications</Text>
        <Switch value={notifications} onValueChange={value => {
          setNotifications(value);
          Alert.alert('Notification preference', 'Preference saved on this device.');
        }} trackColor={{ false: C.border, true: '#9CCAB8' }} thumbColor={notifications ? C.green : '#FFFFFF'} />
      </View>
    </View>

    <Text style={s.groupLabel}>LEGAL & PRIVACY</Text>
    <View style={s.group}>
      {([
        { title: 'Privacy Policy', page: 'privacy' },
        { title: 'Terms of Use', page: 'terms' },
        { title: 'Delete my account', page: 'delete-account' },
      ] as const).map(item => <Pressable key={item.page} accessibilityRole="link" style={s.row}
        onPress={() => {
          if (item.page === 'delete-account') {
            Alert.alert('Before account deletion', 'Sync all offline sales on every device, resolve pending payments and transfer business access if needed. The account deletion page opens in your browser.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Continue', onPress: () => { void openLegalPage(item.page); } },
            ]);
          } else void openLegalPage(item.page);
        }}>
        <Text style={[s.rowText, item.page === 'delete-account' && { color: C.danger }]}>{item.title}</Text>
        <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} size={17} tintColor={C.faint}/>
      </Pressable>)}
    </View>

    <Text style={s.groupLabel}>SUPPORT</Text>
    <Pressable accessibilityRole="button" style={s.row} onPress={() => router.push('/cashier/help')}>
      <View style={s.iconBubble}><SymbolView name={{ ios: 'questionmark.circle', android: 'help_outline', web: 'help_outline' }} size={18} tintColor={C.green} /></View>
      <Text style={s.rowText}>Help &amp; support</Text>
      <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} size={17} tintColor={C.faint} />
    </Pressable>

    <Pressable accessibilityRole="button" onPress={logout} style={s.logout}>
      <View style={s.logoutIcon}><SymbolView name={{ ios: 'rectangle.portrait.and.arrow.right', android: 'logout', web: 'logout' }} size={18} tintColor={C.danger} /></View>
      <Text style={s.logoutText}>Log out</Text>
    </Pressable>
    <Text style={s.footer}>Kassa Business App</Text>
  </KScreen>;
}

const s = StyleSheet.create({
  heading: { color: C.title, fontSize: 26, fontWeight: '800' },
  subtitle: { color: C.muted, fontSize: 14, marginTop: 5 },
  profileCard: { backgroundColor: C.green, borderRadius: 12, padding: 18, marginTop: 20 },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  avatar: { width: 57, height: 57, borderRadius: 29, backgroundColor: '#39947F', alignItems: 'center', justifyContent: 'center' },
  initials: { color: C.white, fontSize: 20, fontWeight: '800' },
  name: { color: C.white, fontSize: 20, fontWeight: '800' },
  role: { color: '#DBF0E9', fontSize: 14, marginTop: 4 },
  activeText: { color: '#CEF0E5', fontSize: 14, marginTop: 8 },
  summary: { color: '#E0F4EC', fontSize: 14, marginTop: 12 },
  groupLabel: { fontSize: 20, color: C.muted, fontWeight: '700', marginTop: 28, marginBottom: 9 },
  group: { gap: 7 },
  row: { backgroundColor: C.white, borderWidth: 1, borderColor: C.border, borderRadius: 9, minHeight: 64, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', marginBottom: 7, gap: 10 },
  iconBubble: { width: 30, height: 30, borderRadius: 15, backgroundColor: C.mint, alignItems: 'center', justifyContent: 'center' },
  rowText: { color: C.title, fontSize: 14, fontWeight: '700', flex: 1 },
  logout: { marginTop: 27, borderWidth: 1, borderColor: '#F3CBCE', borderRadius: 9, backgroundColor: '#FDEBEC', padding: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  logoutIcon: { width: 29, height: 29, borderRadius: 15, backgroundColor: C.white, alignItems: 'center', justifyContent: 'center' },
  logoutText: { color: C.danger, fontWeight: '800', fontSize: 14 },
  footer: { color: C.faint, textAlign: 'center', fontSize: 14, marginTop: 34 },
});
