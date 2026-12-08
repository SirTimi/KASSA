"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { ArrowRight, MailCheck, ShieldCheck } from "lucide-react";
import RecoveryLayout from "@/components/auth/RecoveryLayout";
import styles from "@/components/auth/recovery.module.css";
import local from "./verify-email.module.css";
import { kassaPost } from "@/lib/kassa-client";
import { firstPermittedPath, type BusinessAccess } from "@/lib/kassa-permissions";
import { invitationDestination, needsEmailVerification } from "@/lib/email-verification";

export default function VerifyEmailPage() {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [ready, setReady] = useState(false);
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const inFlight = useRef(false);
  const autoSent = useRef(false);

  useEffect(() => {
    if (!cooldownUntil) return;
    const update = () => setSeconds(Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000)));
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [cooldownUntil]);

  async function sendCode() {
    if (inFlight.current || Date.now() < cooldownUntil) return;
    inFlight.current = true;
    setSending(true);
    setError("");
    setMessage("");
    try {
      const result = await kassaPost<{ verified: boolean; message: string }>("/api/auth/send-email-code", {});
      if (result.verified) setVerified(true);
      else {
        setMessage(result.message);
        setSeconds(60);
        setCooldownUntil(Date.now() + 60_000);
        setCode("");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send a code. Please try again.");
    } finally {
      setSending(false);
      inFlight.current = false;
    }
  }

  useEffect(() => {
    let active = true;
    async function loadProfile() {
      try {
        const response = await fetch("/api/auth/me", { cache: "no-store", credentials: "same-origin" });
        if (!active) return;
        if (response.status === 401) {
          const next = invitationDestination();
          window.location.replace(next ? "/login?next=" + encodeURIComponent(next) : "/login");
          return;
        }
        if (!response.ok) throw new Error("Could not check your account. Refresh and try again.");
        const profile = await response.json();
        if (!active) return;
        if (typeof profile.email !== "string") throw new Error("Could not identify your account. Sign in again.");
        setEmail(profile.email);
        setReady(true);
        if (!needsEmailVerification(profile)) { setVerified(true); return; }
        if (new URLSearchParams(window.location.search).get("send") === "1" && !autoSent.current) {
          autoSent.current = true;
          // Use the current authenticated account only. An existing active code
          // may trigger the server's resend cooldown; the user can still enter it.
          inFlight.current = true;
          setSending(true);
          try {
            const result = await kassaPost<{ verified: boolean; message: string }>("/api/auth/send-email-code", {});
            if (!active) return;
            if (result.verified) setVerified(true);
            else { setMessage(result.message); setSeconds(60); setCooldownUntil(Date.now() + 60_000); }
          } catch (cause) {
            if (active) setError(cause instanceof Error ? cause.message : "Could not send a code. Try again.");
          } finally {
            inFlight.current = false;
            if (active) setSending(false);
          }
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load account.");
      }
    }
    void loadProfile();
    return () => { active = false; };
  }, []);

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !/^\d{6}$/.test(code)) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await kassaPost<{ verified: boolean }>("/api/auth/verify-email", { code });
      if (!result.verified) throw new Error("Could not verify your email.");
      setVerified(true);
      setCode("");
      setMessage("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not verify your email.");
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  }

  async function continueSetup() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const next = invitationDestination();
      if (next) { window.location.replace(next); return; }
      const response = await fetch("/api/businesses/mine", { cache: "no-store", credentials: "same-origin" });
      if (!response.ok) throw new Error("Could not load your business. Try again or sign in.");
      const businesses = await response.json();
      if (!Array.isArray(businesses)) throw new Error("Could not load your business.");
      window.location.replace(firstPermittedPath(businesses as BusinessAccess[]));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not continue.");
      setBusy(false);
      inFlight.current = false;
    }
  }

  return (
    <RecoveryLayout>
      {verified ? <>
        <div className={styles.icon}><ShieldCheck size={25} strokeWidth={1.7} /></div>
        <h1>You&apos;re ready to continue.</h1>
        <p className={styles.description} role="status">Your account can now continue to KASSA.</p>
        <div className={styles.stateActions}>
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <button type="button" className={styles.primary} onClick={continueSetup} disabled={busy}>{busy ? "Loading…" : "Continue to KASSA"} {!busy && <ArrowRight size={18} />}</button>
        </div>
      </> : <>
        <div className={styles.icon}><MailCheck size={25} strokeWidth={1.7} /></div>
        <h1>Verify your email.</h1>
        <p className={styles.description}>{ready ? <>Enter the six-digit code sent to <strong className={local.email}>{email}</strong>. The code expires after 10 minutes.</> : "Checking your account…"}</p>
        {ready && <form onSubmit={verify} className={styles.form} aria-busy={busy || sending}>
          <div className={styles.field}>
            <label htmlFor="code">Verification code</label>
            <input id="code" name="code" className={local.code} type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" required placeholder="000000" value={code} onChange={event => setCode(event.target.value.replace(/[^0-9]/g, "").slice(0, 6))} />
          </div>
          {message && <p className={local.status} role="status">{message}</p>}
          {error && <p className={styles.error} role="alert">{error}</p>}
          <button type="submit" className={styles.primary} disabled={busy || sending || code.length !== 6}>{busy ? "Verifying…" : "Verify email"} {!busy && <ArrowRight size={18} />}</button>
          <p className={local.resend}>Didn&apos;t get a code? <button type="button" className={styles.secondary} onClick={sendCode} disabled={busy || sending || seconds > 0}>{sending ? "Sending…" : seconds > 0 ? "Resend in " + seconds + "s" : "Send a new code"}</button></p>
        </form>}
        {!ready && error && <p className={styles.error} role="alert">{error}</p>}
        <p className={styles.bottom}>Check your spam folder, or <Link href="/login">sign in again</Link> if your session expires.</p>
      </>}
    </RecoveryLayout>
  );
}
