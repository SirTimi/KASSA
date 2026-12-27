import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { confirmEmailCode, confirmSignupCode, requestStatus, sendEmailCode } from './api';
import { C } from './theme';

/** A brand-new account that has no session yet: finished with its password plus the code. */
type PendingSignup = { password: string; resend: () => Promise<unknown> };
type Props = {
  /** Token from the sign-in that was stopped for verification. */
  accessToken: string | null;
  /** Set instead of a token while a new sign-up waits for its code. Neither set hides the screen. */
  signup?: PendingSignup | null;
  email: string;
  onVerified: () => void;
  onClose: () => void;
};

/**
 * Full-screen step shown when the server asks an account to prove its email.
 * A 6-digit code is emailed; entering it lets the interrupted sign-in continue.
 */
export function EmailCodeModal({ accessToken, signup, email, onVerified, onClose }: Props) {
  const open = !!accessToken || !!signup;
  return <Modal visible={open} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
    {open ? <CodeEntry key={accessToken ?? 'signup:' + email} accessToken={accessToken} signup={signup ?? null} email={email}
      onVerified={onVerified} onClose={onClose}/> : null}
  </Modal>;
}

function CodeEntry({ accessToken, signup, email, onVerified, onClose }: Props) {
  const [code, setCode] = useState('');
  // A new sign-up was already emailed its first code by the sign-up request itself.
  const [sending, setSending] = useState(!signup);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState(signup ? 'We sent a 6-digit code to ' + email + '. It expires in 10 minutes.' : '');
  const [error, setError] = useState('');
  // The server allows one code a minute; a new sign-up has just used that minute.
  const [resendAt, setResendAt] = useState(() => signup ? Date.now() + 60_000 : 0);
  const [seconds, setSeconds] = useState(0);
  const inFlight = useRef(false);

  const explain = (cause: unknown, fallback: string) => {
    const status = requestStatus(cause);
    if (status === 401) return 'This took too long and the session expired. Go back and sign in again.';
    if (status === 429) return 'A code was sent recently. Check your inbox and spam folder, or wait a minute before asking again.';
    return cause instanceof Error ? cause.message : fallback;
  };

  const send = async (opening = false) => {
    // A new sign-up was emailed its first code by the sign-up request itself.
    if (opening && signup) return;
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      if (signup) {
        await signup.resend();
        setMessage('If a new code was due, it is on its way to ' + email + '. Check your inbox and spam folder.');
      } else {
        const result = await sendEmailCode(accessToken ?? '');
        if (result.verified) { onVerified(); return; }
        setMessage('We sent a 6-digit code to ' + email + '. It expires in 10 minutes.');
      }
      setError('');
      setCode('');
    } catch (cause) {
      setError(explain(cause, 'Could not send a code. Try again.'));
    } finally {
      // The server allows one code a minute, whether or not this request was the one that sent it.
      setResendAt(Date.now() + 60_000);
      setSending(false);
      inFlight.current = false;
    }
  };

  // Send the first code as soon as the screen opens.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void send(true);
  });

  useEffect(() => {
    if (!resendAt) return;
    const update = () => setSeconds(Math.max(0, Math.ceil((resendAt - Date.now()) / 1000)));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [resendAt]);

  const verify = async () => {
    if (inFlight.current || !/^\d{6}$/.test(code)) return;
    inFlight.current = true;
    setChecking(true); setError('');
    try {
      if (signup) {
        await confirmSignupCode(email, signup.password, code);
      } else {
        const result = await confirmEmailCode(accessToken ?? '', code);
        if (!result.verified) throw new Error('Could not confirm your email.');
      }
      onVerified();
    } catch (cause) {
      setError(explain(cause, 'Could not confirm your email.'));
    } finally {
      setChecking(false);
      inFlight.current = false;
    }
  };

  const busy = sending || checking;
  return <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <View style={s.card}>
      <Text style={s.title}>Confirm your email</Text>
      <Text style={s.text}>
        KASSA needs to know this email address is yours before it opens your business.
      </Text>
      {!!message && <Text style={s.notice} accessibilityRole="alert">{message}</Text>}
      {sending && !message && <Text style={s.text}>Sending your code…</Text>}
      {!!error && <Text style={s.error} accessibilityRole="alert">{error}</Text>}
      <Text style={s.label}>6-digit code</Text>
      <TextInput value={code} onChangeText={value => setCode(value.replace(/\D/g, '').slice(0, 6))}
        keyboardType="number-pad" inputMode="numeric" maxLength={6} autoComplete="one-time-code"
        textContentType="oneTimeCode" placeholder="000000" placeholderTextColor={C.faint}
        accessibilityLabel="Email verification code" editable={!checking} style={s.input}
        onSubmitEditing={() => { void verify(); }}/>
      <Pressable accessibilityRole="button" disabled={busy || code.length !== 6}
        onPress={() => { void verify(); }} style={[s.primary, (busy || code.length !== 6) && s.disabled]}>
        <Text style={s.primaryText}>{checking ? 'Checking…' : 'Confirm email'}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" disabled={busy || seconds > 0}
        onPress={() => { setSending(true); void send(); }} style={s.link}>
        <Text style={[s.linkText, (busy || seconds > 0) && s.linkDisabled]}>
          {seconds > 0 ? 'Send a new code in ' + seconds + 's' : 'Send a new code'}
        </Text>
      </Pressable>
      <Pressable accessibilityRole="button" disabled={checking} onPress={onClose} style={s.link}>
        <Text style={s.linkText}>Back</Text>
      </Pressable>
    </View>
  </KeyboardAvoidingView>;
}

const s = StyleSheet.create({
  screen: { flex: 1, justifyContent: 'center', padding: 22, backgroundColor: '#F8FAF9' },
  card: { backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: C.border, padding: 22 },
  title: { fontSize: 22, fontWeight: '800', color: C.title },
  text: { fontSize: 14, lineHeight: 21, color: C.muted, marginTop: 10 },
  notice: { fontSize: 14, lineHeight: 21, color: C.green, marginTop: 14, fontWeight: '600' },
  error: { fontSize: 14, lineHeight: 21, color: C.danger, marginTop: 14 },
  label: { fontSize: 13, fontWeight: '700', color: C.title, marginTop: 20 },
  input: {
    borderWidth: 1, borderColor: C.border, borderRadius: 10, paddingVertical: 13, paddingHorizontal: 14,
    fontSize: 24, letterSpacing: 8, color: C.title, marginTop: 8, textAlign: 'center',
  },
  primary: { backgroundColor: C.green, borderRadius: 10, paddingVertical: 15, alignItems: 'center', marginTop: 18 },
  disabled: { opacity: 0.45 },
  primaryText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  link: { alignSelf: 'center', padding: 12, marginTop: 4 },
  linkText: { color: C.green, fontSize: 14, fontWeight: '700' },
  linkDisabled: { color: C.faint },
});
