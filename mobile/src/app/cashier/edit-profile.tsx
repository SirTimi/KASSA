import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useKassaSession } from '@/components/kassa-demo/api';
import { C } from '@/components/kassa-demo/theme';
import { KButton, KField, KScreen } from '@/components/kassa-demo/ui';

// Every signed-in person can correct their own name and phone number.
// The email is the sign-in and is not editable here.
export default function EditProfile() {
  const session = useKassaSession();
  const router = useRouter();
  const [fullName, setFullName] = useState(session.user?.fullName ?? '');
  const [phone, setPhone] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const request = session.request;

  useEffect(() => {
    let active = true;
    request<{ fullName: string; phone: string | null }>('auth/me').then(profile => {
      if (!active) return;
      setFullName(profile.fullName); setPhone(profile.phone ?? ''); setLoaded(true);
    }).catch(cause => {
      if (active) setError(cause instanceof Error ? cause.message : 'Could not load your details.');
    });
    return () => { active = false; };
  }, [request]);

  const save = async () => {
    if (saving || !loaded) return;
    const name = fullName.trim();
    if (name.length < 2 || name.length > 120) { setError('Enter your full name.'); return; }
    const digits = phone.replace(/\D/g, '');
    if (phone.trim() && (digits.length < 7 || digits.length > 15)) { setError('Enter a phone number with 7 to 15 digits, or leave it empty.'); return; }
    setSaving(true); setError(''); setNotice('');
    try {
      const saved = await session.updateProfile({ fullName: name, phone: phone.trim() });
      setFullName(saved.fullName); setPhone(saved.phone ?? '');
      setNotice('Your details were saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save your details.');
    } finally { setSaving(false); }
  };

  return <KScreen back showBrand={false} showPreviewLabel={false}>
    <Text style={s.title}>My details</Text>
    <Text style={s.subtitle}>Your name appears on sales, stock changes and staff lists.</Text>
    <View style={s.form}>
      <KField label="Full name" value={fullName} onChangeText={setFullName} placeholder="Your full name"/>
      <KField label="Phone number (optional)" value={phone} onChangeText={setPhone} placeholder="0803 000 0000" keyboardType="phone-pad"/>
      <Text style={s.label}>Email address</Text>
      <Text style={s.email}>{session.user?.email ?? ''}</Text>
      <Text style={s.hint}>Your email is your sign-in and cannot be changed here.</Text>
      {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
      {!!notice && <Text style={s.notice}>{notice}</Text>}
      <KButton text={saving ? 'Saving…' : 'Save details'} disabled={saving || !loaded} onPress={() => { void save(); }}/>
      <KButton text="Back" variant="outline" disabled={saving} onPress={() => router.back()}/>
    </View>
  </KScreen>;
}

const s = StyleSheet.create({
  title: { fontSize: 26, fontWeight: '800', color: C.title },
  subtitle: { fontSize: 14, color: C.muted, marginTop: 4 },
  form: { marginTop: 27, gap: 8 },
  label: { fontSize: 14, color: C.title, fontWeight: '800' },
  email: { fontSize: 14, color: C.text, marginTop: 4 },
  hint: { fontSize: 12, color: C.muted, marginBottom: 14 },
  error: { color: C.danger, fontSize: 14, lineHeight: 20, marginBottom: 8 },
  notice: { color: C.green, fontSize: 14, marginBottom: 8 },
});
