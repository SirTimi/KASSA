"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Eye, EyeOff, KeyRound, Lock, Link2Off } from "lucide-react";
import RecoveryLayout from "@/components/auth/RecoveryLayout";
import styles from "@/components/auth/recovery.module.css";
import { kassaPost } from "@/lib/kassa-client";

export default function ResetPasswordPage() {
  const [token, setToken] = useState("");
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    // The token is in the URL fragment, which only the browser can read.
    const timer = setTimeout(() => {
      setToken(new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "");
      setReady(true);
    }, 0);
    return () => clearTimeout(timer);
  }, []);
  const valid = /^[A-Za-z0-9_-]{43}$/.test(token);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !valid) return;
    if (password !== confirm) { setError("Passwords do not match."); return; }
    if (password.length < 12 || new TextEncoder().encode(password).length > 72) {
      setError("Use at least 12 characters and at most 72 UTF-8 bytes.");
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await kassaPost("/api/auth/reset-password", { token, newPassword: password });
      setDone(true);
      setToken("");
      setPassword("");
      setConfirm("");
      window.history.replaceState(null, "", "/reset-password");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to reset password.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <RecoveryLayout>
      {done ? (
        <>
          <div className={styles.icon}><CheckCircle2 size={25} strokeWidth={1.8} /></div>
          <h1>Password updated.</h1>
          <p className={styles.description} role="status">Your password has been reset successfully. Sign in with your new password to return to your business.</p>
          <div className={styles.stateActions}><Link href="/login" className={styles.primary}>Log in <ArrowRight size={18} /></Link></div>
        </>
      ) : !ready ? (
        <>
          <div className={styles.icon}><KeyRound size={24} strokeWidth={1.7} /></div>
          <h1>Checking your link…</h1>
          <p className={styles.description} role="status">Preparing the password reset form.</p>
        </>
      ) : !valid ? (
        <>
          <div className={`${styles.icon} ${styles.iconWarning}`}><Link2Off size={24} strokeWidth={1.7} /></div>
          <h1>Invalid reset link.</h1>
          <p className={styles.description} role="alert">This reset link is incomplete or invalid. Request a new link to continue.</p>
          <div className={styles.stateActions}><Link href="/forgot-password" className={styles.primary}>Request a new link <ArrowRight size={18} /></Link></div>
        </>
      ) : (
        <>
          <div className={styles.icon}><Lock size={24} strokeWidth={1.7} /></div>
          <h1>Create a new password.</h1>
          <p className={styles.description}>Choose a password for your KASSA account that you do not use elsewhere.</p>
          <form onSubmit={handleSubmit} className={styles.form} aria-busy={busy}>
            <div className={styles.field}>
              <label htmlFor="password">New password</label>
              <div className={styles.inputWrap}>
                <span className={styles.inputIcon} aria-hidden="true"><Lock size={18} strokeWidth={1.7} /></span>
                <input id="password" name="password" className={styles.password} type={showPassword ? "text" : "password"} autoComplete="new-password" required minLength={12} maxLength={72} aria-describedby="password-hint" placeholder="Create password" value={password} onChange={event => setPassword(event.target.value)} />
                <button type="button" className={styles.visibility} aria-label={showPassword ? "Hide password" : "Show password"} aria-controls="password" aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button>
              </div>
            </div>
            <div className={styles.field}>
              <label htmlFor="confirm">Confirm password</label>
              <div className={styles.inputWrap}>
                <span className={styles.inputIcon} aria-hidden="true"><Lock size={18} strokeWidth={1.7} /></span>
                <input id="confirm" name="confirm" className={styles.password} type={showConfirm ? "text" : "password"} autoComplete="new-password" required minLength={12} maxLength={72} placeholder="Re-enter password" value={confirm} onChange={event => setConfirm(event.target.value)} />
                <button type="button" className={styles.visibility} aria-label={showConfirm ? "Hide confirm password" : "Show confirm password"} aria-controls="confirm" aria-pressed={showConfirm} onClick={() => setShowConfirm(value => !value)}>{showConfirm ? <EyeOff size={18} /> : <Eye size={18} />}</button>
              </div>
            </div>
            <p id="password-hint" className={styles.hint}>Use at least 12 characters.</p>
            {error && <p className={styles.error} role="alert">{error}</p>}
            <button type="submit" className={styles.primary} disabled={busy}>{busy ? "Saving…" : "Reset password"} {!busy && <ArrowRight size={18} />}</button>
          </form>
          <p className={styles.bottom}>Need another reset link? <Link href="/forgot-password">Request a new link</Link></p>
        </>
      )}
    </RecoveryLayout>
  );
}
