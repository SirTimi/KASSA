"use client";

import { useRef, useState } from "react";
import type { FormEvent, InputHTMLAttributes, ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, ChartColumn, Eye, EyeOff, Lock, Mail, Package, Phone, User, Users } from "lucide-react";
import { KassaRequestError, kassaPost } from "@/lib/kassa-client";
import styles from "./signup.module.css";

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  icon: ReactNode;
  trailing?: ReactNode;
};

function Field({ label, icon, trailing, id, ...props }: FieldProps) {
  return (
    <div className={styles.field}>
      <label htmlFor={id}>{label}</label>
      <div className={styles.inputWrap}>
        <span className={styles.inputIcon} aria-hidden="true">{icon}</span>
        <input id={id} className={trailing ? styles.withTrailing : undefined} {...props} />
        {trailing}
      </div>
    </div>
  );
}

export default function SignUpPage() {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const inFlight = useRef(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const fields = new FormData(event.currentTarget);
    const fullName = String(fields.get("fullName") ?? "").trim();
    const email = String(fields.get("email") ?? "").trim();
    const phone = String(fields.get("phone") ?? "").trim();
    const password = String(fields.get("password") ?? "");
    const confirmation = String(fields.get("confirmPassword") ?? "");

    if (!fullName) { setError("Enter your full name."); return; }
    if (password !== confirmation) { setError("Passwords do not match."); return; }
    if (password.length < 12) { setError("Use at least 12 characters for your password."); return; }
    if (new TextEncoder().encode(password).length > 72) { setError("Your password is too long. Use up to 72 bytes."); return; }
    if (fields.get("acceptTerms") !== "on") { setError("Accept the terms to create your account."); return; }

    inFlight.current = true;
    setSubmitting(true);
    setError("");
    try {
      const registration = await kassaPost<{ emailVerificationRequired?: boolean }>("/api/auth/register", { fullName, email, phone: phone || undefined, password });
      // Business details are collected by onboarding. Never reuse a previous
      // account's draft business information on this device.
      try { sessionStorage.removeItem("kassa_onboarding_prefill"); } catch { /* Storage may be unavailable. */ }
      if (registration.emailVerificationRequired) window.location.replace("/verify-email?send=1");
      else router.replace("/onboarding");
    } catch (cause) {
      setError(cause instanceof KassaRequestError && cause.status < 500
        ? cause.message
        : "We could not confirm your account creation. Try signing in with your email and password before registering again.");
      inFlight.current = false;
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

        <div className={styles.formContainer}>
          <div className={styles.intro}>
            <h1>Create your KASSA account</h1>
            <p>Manage your sales, stock and team in one place. Set up your business after signup.</p>
          </div>

          <form className={styles.form} onSubmit={handleSubmit} aria-busy={submitting}>
            <Field label="Full name" id="fullName" name="fullName" placeholder="e.g. Ada Okafor" autoComplete="name" maxLength={120} required icon={<User size={18} strokeWidth={1.7} />} />
            <div className={styles.contactRow}>
              <Field label="Email address" id="email" name="email" type="email" placeholder="you@example.com" autoComplete="email" maxLength={254} required icon={<Mail size={18} strokeWidth={1.7} />} />
              <Field label="Phone number (optional)" id="phone" name="phone" type="tel" placeholder="+234" autoComplete="tel" maxLength={32} icon={<Phone size={18} strokeWidth={1.7} />} />
            </div>
            <div className={styles.passwordRow}>
              <Field label="Password" id="password" name="password" type={showPassword ? "text" : "password"} placeholder="Create password" autoComplete="new-password" minLength={12} maxLength={72} required aria-describedby="password-hint" icon={<Lock size={18} strokeWidth={1.7} />}
                trailing={<button type="button" className={styles.visibility} aria-label={showPassword ? "Hide password" : "Show password"} aria-controls="password" aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button>} />
              <Field label="Confirm password" id="confirmPassword" name="confirmPassword" type={showConfirmPassword ? "text" : "password"} placeholder="Re-enter password" autoComplete="new-password" minLength={12} maxLength={72} required icon={<Lock size={18} strokeWidth={1.7} />}
                trailing={<button type="button" className={styles.visibility} aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"} aria-controls="confirmPassword" aria-pressed={showConfirmPassword} onClick={() => setShowConfirmPassword(value => !value)}>{showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button>} />
            </div>
            <p id="password-hint" className={styles.hint}>Use at least 12 characters.</p>

            <div className={styles.consent}>
              <input id="acceptTerms" name="acceptTerms" type="checkbox" required />
              <label htmlFor="acceptTerms">I agree to KASSA&apos;s <Link href="/terms" target="_blank" rel="noopener noreferrer">Terms of Service</Link> and <Link href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</Link>.</label>
            </div>

            {error && <p className={styles.error} role="alert">{error}</p>}
            <button type="submit" className={styles.submit} disabled={submitting}>
              {submitting ? "Creating account…" : "Create account"}
              {!submitting && <ArrowRight size={18} aria-hidden="true" />}
            </button>
            <p className={styles.signIn}>Already have an account? <Link href="/login">Log in</Link></p>
          </form>
        </div>
        <footer className={styles.footer}>Built for Nigerian businesses.</footer>
      </div>

      <aside className={styles.photoSide} aria-label="KASSA for retailers">
        <Image src="/landing/retail-owner.webp" alt="Illustrative portrait of a shop owner in her retail store" fill sizes="(min-width: 900px) 50vw, 1px" className={styles.photo} />
        <div className={styles.photoShade} />
        <div className={styles.photoCopy}>
          <div className={styles.accent} />
          <h2>Set up your store.<br />Start selling with confidence.</h2>
          <ul>
            <li><ChartColumn size={19} strokeWidth={1.8} /> Track your sales and expenses</li>
            <li><Package size={19} strokeWidth={1.8} /> Keep inventory in check</li>
            <li><Users size={19} strokeWidth={1.8} /> Manage your team</li>
          </ul>
        </div>
      </aside>
    </main>
  );
}
