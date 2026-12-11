"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { listOfflineSales, setOfflineActiveUser } from "@/lib/offline-sales";
import styles from "@/components/legal/legal.module.css";

type Profile = { id: string; email: string };

export default function AccountDeletionForm() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [password, setPassword] = useState("");
  const [phrase, setPhrase] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [closed, setClosed] = useState(false);
  const [error, setError] = useState("");
  const flight = useRef(false);

  async function checkAccount() {
    if (flight.current) return;
    flight.current = true;
    setBusy(true); setError(""); setProfile(null); setPassword(""); setPhrase(""); setConfirmed(false);
    try {
      const response = await fetch("/api/auth/me", { cache: "no-store", credentials: "same-origin" });
      if (response.status === 401) throw new Error("Sign in using the link above, then return to this page and check your account.");
      if (!response.ok) throw new Error("Unable to verify your account right now. Try again or use the email request.");
      const data: unknown = await response.json();
      if (!data || typeof data !== "object" || !("id" in data) || typeof data.id !== "string" ||
        !("email" in data) || typeof data.email !== "string") throw new Error("Account response was incomplete.");
      setProfile({ id: data.id, email: data.email });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to verify account."); }
    finally { flight.current = false; setBusy(false); }
  }

  async function closeAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (flight.current || !profile || !password || phrase !== "DELETE ACCOUNT" || !confirmed || closed) return;
    if (!window.confirm("Permanently close the KASSA account " + profile.email + "? This cannot be undone.")) return;
    flight.current = true; setBusy(true); setError("");
    try {
      const local = await listOfflineSales();
      if (local.some(sale => sale.userId === profile.id && sale.status !== "synced")) {
        throw new Error("This browser contains unsynced sales for this account. Resolve them before closing it.");
      }
      const result = await fetch("/api/account/delete", {
        method: "DELETE", headers: { "Content-Type": "application/json" }, credentials: "same-origin", cache: "no-store",
        body: JSON.stringify({ expectedUserId: profile.id, password, confirmation: phrase }),
      });
      const body = await result.json().catch(() => null);
      if (!result.ok || body?.closed !== true) {
        throw new Error(typeof body?.message === "string" ? body.message : "Account closure was not confirmed. Please contact support before retrying.");
      }
      setClosed(true); setProfile(null); setPassword(""); setPhrase("");
      try { await setOfflineActiveUser(null); localStorage.removeItem("selectedBranchId"); localStorage.removeItem("selectedBranch"); } catch { /* Server credentials have already been revoked. */ }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Account closure failed. Contact support."); }
    finally { flight.current = false; setBusy(false); }
  }

  if (closed) return <p role="status"><strong>Your login is permanently closed.</strong> For deletion of any remaining personal information, use the email request above.</p>;
  return <div className={styles.form}>
    <p><Link href="/login" target="_blank" rel="noopener noreferrer">Sign in in a new tab</Link>, then return here.</p>
    <button type="button" disabled={busy} onClick={() => void checkAccount()}>{busy ? "Please wait…" : "Check signed-in account"}</button>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {profile && <form onSubmit={closeAccount} aria-busy={busy}>
      <p>Signed in as <strong>{profile.email}</strong></p>
      <label htmlFor="deletion-password">Current password</label>
      <input id="deletion-password" type="password" autoComplete="current-password" required maxLength={128} value={password} onChange={event => setPassword(event.target.value)} disabled={busy}/>
      <label htmlFor="deletion-confirmation">Type DELETE ACCOUNT</label>
      <input id="deletion-confirmation" autoComplete="off" required value={phrase} onChange={event => setPhrase(event.target.value)} disabled={busy}/>
      <label className={styles.confirm}><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)}/> I have resolved offline sales on all devices and understand that this action permanently closes my login.</label>
      <button type="submit" disabled={busy || !password || phrase !== "DELETE ACCOUNT" || !confirmed}>Permanently close my account</button>
    </form>}
  </div>;
}
