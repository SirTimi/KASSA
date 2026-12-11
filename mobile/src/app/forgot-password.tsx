import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { requestPasswordReset } from '@/components/kassa-demo/api';
import { KScreen, KButton } from '@/components/kassa-demo/ui';
import { C } from '@/components/kassa-demo/theme';

export default function ForgotPassword() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const flight = useRef(false);

  async function send() {
    if (flight.current) return;
    const address = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(address) || address.length > 254) {
      setError('Enter a valid email address.'); return;
    }
    flight.current = true;
    setBusy(true); setError('');
    try {
      await requestPasswordReset(address);
      // The backend deliberately returns the same response for unknown and
      // eligible accounts. Do not claim delivery or disclose account existence.
      setSent(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to request a reset. Try again.');
    } finally { flight.current = false; setBusy(false); }
  }

  return <KScreen nav={false} showBrand loginSizedBrand>
    <View style={s.icon}><SymbolView name={sent ? { ios: 'envelope.badge.shield.half.filled', android: 'mark_email_read', web: 'mark_email_read' } : { ios: 'lock.rotation', android: 'lock_reset', web: 'lock_reset' }} size={26} tintColor={C.green}/></View>
    <Text style={s.title}>{sent ? 'Check your inbox.' : 'Forgot your password?'}</Text>
    <Text style={s.description}>{sent
      ? 'If an eligible account exists, a password reset email will be sent. Check your inbox and spam folder. Open the link in the email to set a new password on the secure KASSA website, then return here to sign in. The link expires after 30 minutes.'
      : 'Enter the email address associated with your KASSA account. We will request a secure password reset link.'}</Text>
    {!sent && <>
      <Text style={s.label}>Email address</Text>
      <TextInput accessibilityLabel="Email address" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" maxLength={254} editable={!busy} placeholder="you@example.com" placeholderTextColor={C.muted} style={s.field}/>
      {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
      <KButton text={busy ? 'Sending…' : 'Send reset link'} disabled={busy} onPress={() => { void send(); }}/>
    </>}
    {sent && <KButton text="Back to login" onPress={() => router.replace('/login')}/>}
    <Pressable accessibilityRole="button" disabled={busy} style={s.secondary} onPress={() => {
      if (sent) { setSent(false); setError(''); }
      else router.replace('/login');
    }}><Text style={s.link}>{sent ? 'Use another email or try again' : 'Back to login'}</Text></Pressable>
  </KScreen>;
}
const s = StyleSheet.create({
  icon: { backgroundColor: C.mint, borderRadius: 12, width: 54, height: 54, alignItems: 'center', justifyContent: 'center', marginBottom: 18 },
  title: { color: C.title, fontSize: 28, fontWeight: '800', lineHeight: 35 },
  description: { color: C.muted, fontSize: 15, lineHeight: 23, marginTop: 10, marginBottom: 25 },
  label: { color: C.title, fontWeight: '700', fontSize: 14, marginBottom: 9 },
  field: { borderWidth: 1, borderColor: C.border, borderRadius: 9, backgroundColor: C.white, color: C.title, minHeight: 54, paddingHorizontal: 14, fontSize: 15, marginBottom: 16 },
  error: { color: C.danger, fontSize: 14, lineHeight: 21, marginBottom: 14 },
  secondary: { minHeight: 48, justifyContent: 'center', alignItems: 'center', marginTop: 12 },
  link: { color: C.green, fontWeight: '700', fontSize: 14 },
});
