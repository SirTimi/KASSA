"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ChartColumn, Eye, EyeOff, Lock, Mail, Package, Users } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import styles from "../sign-up/signup.module.css";
import loginStyles from "./login.module.css";
import { verificationPath, needsEmailVerification } from "@/lib/email-verification";
import { isInviteReturnPath } from "@/lib/invite-token";
import { kassaPost } from "@/lib/kassa-client";
import { firstPermittedPath, type BusinessAccess } from "@/lib/kassa-permissions";
import { setOfflineActiveUser } from "@/lib/offline-sales";
import { SUPPORT_EMAIL, SUPPORT_EMAIL_LINK, SUPPORT_PHONE, SUPPORT_PHONE_LINK } from "@/lib/support-contact";

export default function LoginPage() {
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState("");
  const signingInRef = useRef(false);

  // A returning user with an active Remember Me cookie should not have
  // to enter their password again. /api/auth/me refreshes expired access
  // cookies through the server-side proxy when the remembered session is valid.
  useEffect(() => {
    let active = true;
    async function restoreSession() {
      try {
        const existing = await fetch("/api/auth/me", {
          cache: "no-store", credentials: "same-origin",
        });
        if (!existing.ok || !active || signingInRef.current) return;
        const profile: unknown = await existing.json();
        if (profile && typeof profile === "object" && "id" in profile &&
          typeof (profile as { id: unknown }).id === "string") {
          await setOfflineActiveUser((profile as { id: string }).id);
        }
        if (active && !signingInRef.current && needsEmailVerification(profile)) {
          window.location.replace(verificationPath());
          return;
        }
        const response = await fetch("/api/businesses/mine", {
          cache: "no-store", credentials: "same-origin",
        });
        if (!response.ok || !active || signingInRef.current) return;
        const businesses: unknown = await response.json();
        if (Array.isArray(businesses) && active && !signingInRef.current) {
          window.location.replace(firstPermittedPath(businesses as BusinessAccess[]));
        }
      } catch {
        // A backend outage should not prevent manual login from being shown.
      }
    }
    void restoreSession();
    return () => { active = false; };
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;

    signingInRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      await kassaPost("/api/auth/login", { email, password, rememberMe });
      // A Route Handler sets an HttpOnly cookie; verify the browser actually
      // returned it before navigating to a protected page. This is especially
      // useful on phones visiting the development server by its LAN IP.
      const sessionResponse = await fetch("/api/auth/me", {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (sessionResponse.status === 401) {
        throw new Error(
          "Your password was accepted, but Kassa could not verify the session. " +
          "Check that this browser allows cookies and use the same Kassa address each time. " +
          "For local HTTP testing, run npm run dev rather than a production build."
        );
      }
      if (!sessionResponse.ok) {
        throw new Error(
          "Signed in, but your session could not be verified. Check that the Kassa backend is running."
        );
      }
      const currentUser: unknown = await sessionResponse.json();
      if (!currentUser || typeof currentUser !== "object" || !("id" in currentUser) ||
        typeof (currentUser as { id: unknown }).id !== "string") {
        throw new Error("Kassa could not identify the signed-in staff account.");
      }
      await setOfflineActiveUser((currentUser as { id: string }).id);

      if (needsEmailVerification(currentUser)) {
        window.location.replace(verificationPath());
        return;
      }

      // Invitations return staff to the one-time acceptance screen after login.
      const next = new URLSearchParams(window.location.search).get("next");
      if (isInviteReturnPath(next)) {
        // A full navigation avoids reusing pre-login Router Cache state.
        window.location.replace(next);
        return;
      }

      const response = await fetch("/api/businesses/mine", {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!response.ok) {
        const reason = response.status === 401
          ? "Your login session was not accepted by the server."
          : "Signed in, but couldn't load your businesses. Check your backend connection.";
        throw new Error(reason);
      }
      const businesses: unknown = await response.json();
      const destination = Array.isArray(businesses)
        ? firstPermittedPath(businesses as BusinessAccess[])
        : "/onboarding";
      // Re-request the landing page from the server, carrying the new cookie.
      // router.replace() can reuse an unauthenticated pre-login client route.
      window.location.replace(destination);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to sign in.");
    } finally {
      signingInRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <main className={styles.page}>
      <div className={styles.formSide}>
        <header className={styles.header}>
          <Link href="/" className={styles.brand} aria-label="KASSA home">
            <Image src="/logo.png" alt="" width={38} height={38} unoptimized />
            <span>KASSA</span>
          </Link>
          <Link href="/" className={styles.back}><ArrowLeft size={16} /> <span>Back to home</span></Link>
        </header>

        <div className={`${styles.formContainer} ${loginStyles.container}`}>
          <div className={`${styles.intro} ${loginStyles.intro}`}>
            <h1>Welcome back.</h1>
            <p>Log in to your KASSA account to manage your business.</p>
          </div>

          <form onSubmit={handleSubmit} className={`${styles.form} ${loginStyles.form}`} aria-busy={submitting}>
            <div className={styles.field}>
              <label htmlFor="email">Email address</label>
              <div className={styles.inputWrap}>
                <span className={styles.inputIcon} aria-hidden="true"><Mail size={18} strokeWidth={1.7} /></span>
                <input id="email" name="email" type="email" autoComplete="username" required placeholder="you@example.com" value={email} onChange={event => setEmail(event.target.value)} />
              </div>
            </div>
            <div className={styles.field}>
              <label htmlFor="password">Password</label>
              <div className={styles.inputWrap}>
                <span className={styles.inputIcon} aria-hidden="true"><Lock size={18} strokeWidth={1.7} /></span>
                <input id="password" name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" required placeholder="Enter your password" value={password} onChange={event => setPassword(event.target.value)} className={styles.withTrailing} />
                <button type="button" className={styles.visibility} aria-label={showPassword ? "Hide password" : "Show password"} aria-controls="password" aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button>
              </div>
            </div>

            <div className={loginStyles.options}>
              <label className={loginStyles.remember}>
                <input type="checkbox" name="rememberMe" checked={rememberMe} onChange={event => setRememberMe(event.target.checked)} disabled={submitting} />
                <span>Remember me</span>
              </label>
              <Link href="/forgot-password" className={loginStyles.recovery}>Forgot password?</Link>
            </div>

            {error && <p role="alert" className={styles.error}>{error}</p>}
            <button type="submit" disabled={submitting} className={styles.submit}>
              {submitting ? "Signing in…" : "Log in"} {!submitting && <ArrowRight size={18} aria-hidden="true" />}
            </button>

            <p className={`${styles.signIn} ${loginStyles.signup}`}>New to KASSA? <Link href="/sign-up">Create an account</Link></p>
          </form>
        </div>
        <footer className={styles.footer}>Built for Nigerian businesses.<br />Support: <a href={SUPPORT_PHONE_LINK} style={{ color: "inherit", textDecoration: "underline" }}>{SUPPORT_PHONE}</a> · <a href={SUPPORT_EMAIL_LINK} style={{ color: "inherit", textDecoration: "underline" }}>{SUPPORT_EMAIL}</a></footer>
      </div>

      <aside className={styles.photoSide} aria-label="KASSA for retailers">
        <Image src="/landing/retail-owner.webp" alt="Illustrative portrait of a shop owner in her retail store" fill sizes="(min-width: 900px) 50vw, 1px" className={styles.photo} />
        <div className={styles.photoShade} />
        <div className={styles.photoCopy}>
          <div className={styles.accent} />
          <h2>Your entire business.<br />Under control.</h2>
          <ul>
            <li><ChartColumn size={19} strokeWidth={1.8} /> Stay on top of sales and expenses</li>
            <li><Package size={19} strokeWidth={1.8} /> Know what is in stock</li>
            <li><Users size={19} strokeWidth={1.8} /> Manage your staff and branches</li>
          </ul>
        </div>
      </aside>
    </main>
  );
}
