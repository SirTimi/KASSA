"use client";

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { ArrowRight, KeyRound, Mail, MailCheck } from "lucide-react";
import RecoveryLayout from "@/components/auth/RecoveryLayout";
import styles from "@/components/auth/recovery.module.css";
import { kassaPost } from "@/lib/kassa-client";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const inFlight = useRef(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await kassaPost<{ message: string }>("/api/auth/forgot-password", { email: email.trim() });
      setMessage(result.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to request a reset.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <RecoveryLayout>
      {message ? (
        <>
          <div className={styles.icon}><MailCheck size={24} strokeWidth={1.7} /></div>
          <h1>Check your inbox.</h1>
          <p className={styles.description} role="status">{message}</p>
          <p className={styles.bottom}>If an email arrives, follow the link inside. Check your spam folder if needed.</p>
          <div className={styles.stateActions}>
            <Link href="/login" className={styles.primary}>Back to login <ArrowRight size={18} /></Link>
            <button type="button" className={styles.secondary} onClick={() => { setMessage(""); setError(""); }}>Use another email or try again</button>
          </div>
        </>
      ) : (
        <>
          <div className={styles.icon}><KeyRound size={24} strokeWidth={1.7} /></div>
          <h1>Forgot your password?</h1>
          <p className={styles.description}>Enter the email address associated with your KASSA account to request a password reset link.</p>
          <form onSubmit={handleSubmit} className={styles.form} aria-busy={busy}>
            <div className={styles.field}>
              <label htmlFor="email">Email address</label>
              <div className={styles.inputWrap}>
                <span className={styles.inputIcon} aria-hidden="true"><Mail size={18} strokeWidth={1.7} /></span>
                <input id="email" name="email" type="email" autoComplete="email" required maxLength={254} placeholder="you@example.com" value={email} onChange={event => setEmail(event.target.value)} />
              </div>
            </div>
            {error && <p className={styles.error} role="alert">{error}</p>}
            <button type="submit" className={styles.primary} disabled={busy}>{busy ? "Sending…" : "Send reset link"} {!busy && <ArrowRight size={18} />}</button>
          </form>
          <p className={styles.bottom}>Remember your password? <Link href="/login">Log in</Link></p>
        </>
      )}
    </RecoveryLayout>
  );
}
