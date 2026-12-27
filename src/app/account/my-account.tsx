"use client";

import { useEffect, useState } from "react";
import { kassaSend } from "@/lib/kassa-client";

const cardClass = "rounded-xl border border-gray-200 bg-white p-5 sm:p-6";
const fieldClass = "mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-sm";
const buttonClass = "rounded-lg bg-emerald-800 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50";

/** The signed-in person's own name, phone and password. Available to every role. */
export default function MyAccountSection() {
  const [profile, setProfile] = useState<{ fullName: string; phone: string; email: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [passwords, setPasswords] = useState({ current: "", next: "", confirm: "" });

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { cache: "no-store", credentials: "same-origin" })
      .then((response) => {
        if (response.status === 401) window.location.replace("/login");
        return response.ok ? response.json() : Promise.reject(new Error("Unable to load your details."));
      })
      .then((data: { fullName?: string; phone?: string | null; email?: string }) => {
        if (active) setProfile({ fullName: data.fullName ?? "", phone: data.phone ?? "", email: data.email ?? "" });
      })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Unable to load your details."); });
    return () => { active = false; };
  }, []);

  async function saveDetails() {
    if (!profile || busy) return;
    if (!profile.fullName.trim()) return setError("Enter your full name.");
    setBusy(true); setError(""); setNotice("");
    try {
      const saved = await kassaSend<{ fullName: string; phone: string | null }>("PATCH", "/api/auth/me",
        { fullName: profile.fullName.trim(), phone: profile.phone.trim() });
      setProfile({ ...profile, fullName: saved.fullName, phone: saved.phone ?? "" });
      setNotice("Your details were saved.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save your details."); }
    finally { setBusy(false); }
  }

  async function changePassword() {
    if (busy) return;
    if (!passwords.current) return setError("Enter your current password.");
    if (passwords.next.length < 12 || new TextEncoder().encode(passwords.next).length > 72) {
      return setError("Use at least 12 characters and at most 72 bytes for the new password.");
    }
    if (passwords.next !== passwords.confirm) return setError("The new passwords do not match.");
    setBusy(true); setError(""); setNotice("");
    try {
      await kassaSend("POST", "/api/auth/change-password", { currentPassword: passwords.current, newPassword: passwords.next });
      // Every device is signed out when the password changes, including this one.
      window.location.replace("/login");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to change your password.");
      setBusy(false);
    }
  }

  return (
    <>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-100 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
      <section className={cardClass}>
        <h2 className="mb-1 text-lg font-semibold text-gray-900">My details</h2>
        <p className="mb-5 text-sm text-gray-500">Your name appears on sales, stock changes and staff lists.</p>
        {!profile ? <p className="text-sm text-gray-500">Loading…</p> : (
          <form className="grid gap-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void saveDetails(); }}>
            <label className="text-sm font-medium text-gray-700">Full name
              <input className={fieldClass} maxLength={120} required value={profile.fullName} disabled={busy}
                onChange={(event) => setProfile({ ...profile, fullName: event.target.value })}/>
            </label>
            <label className="text-sm font-medium text-gray-700">Phone number (optional)
              <input className={fieldClass} maxLength={32} type="tel" value={profile.phone} disabled={busy}
                onChange={(event) => setProfile({ ...profile, phone: event.target.value })}/>
            </label>
            <label className="text-sm font-medium text-gray-700 sm:col-span-2">Email address
              <input className={fieldClass + " bg-gray-50 text-gray-500"} value={profile.email} readOnly/>
              <span className="mt-1 block text-xs font-normal text-gray-500">Your email is your sign-in and cannot be changed here.</span>
            </label>
            <div className="sm:col-span-2"><button className={buttonClass} disabled={busy}>{busy ? "Saving…" : "Save details"}</button></div>
          </form>
        )}
      </section>
      <section className={cardClass}>
        <h2 className="mb-1 text-lg font-semibold text-gray-900">Change password</h2>
        <p className="mb-5 text-sm text-gray-500">Changing it signs you out on every device, including this one.</p>
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void changePassword(); }}>
          <label className="text-sm font-medium text-gray-700 sm:col-span-2">Current password
            <input className={fieldClass} type="password" autoComplete="current-password" required disabled={busy}
              value={passwords.current} onChange={(event) => setPasswords({ ...passwords, current: event.target.value })}/>
          </label>
          <label className="text-sm font-medium text-gray-700">New password
            <input className={fieldClass} type="password" autoComplete="new-password" minLength={12} maxLength={128} required disabled={busy}
              value={passwords.next} onChange={(event) => setPasswords({ ...passwords, next: event.target.value })}/>
            <span className="mt-1 block text-xs font-normal text-gray-500">At least 12 characters.</span>
          </label>
          <label className="text-sm font-medium text-gray-700">Confirm new password
            <input className={fieldClass} type="password" autoComplete="new-password" minLength={12} maxLength={128} required disabled={busy}
              value={passwords.confirm} onChange={(event) => setPasswords({ ...passwords, confirm: event.target.value })}/>
          </label>
          <div className="sm:col-span-2"><button className={buttonClass} disabled={busy}>{busy ? "Saving…" : "Change password"}</button></div>
        </form>
      </section>
    </>
  );
}
