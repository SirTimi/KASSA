"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import Logo from "@/components/logo";
import { kassaPost } from "@/lib/kassa-client";

export default function ResetPasswordPage() {
  const [token, setToken] = useState("");
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const value = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
    setToken(value); setReady(true);
  }, []);
  const valid = /^[A-Za-z0-9_-]{43}$/.test(token);
  return <main className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
    <div className="w-full max-w-md rounded-xl border border-gray-200 bg-white p-7">
      <Logo/><h1 className="mt-6 text-2xl font-bold text-gray-900">Reset password</h1>
      {done ? <p role="status" className="mt-4 text-sm text-emerald-800">Password reset successfully. Sign in with your new password.</p> : !ready ? <p className="mt-4 text-sm">Checking link…</p> : !valid ? <p role="alert" className="mt-4 text-sm text-red-700">This reset link is incomplete. Request a new one.</p> :
        <form className="mt-6 space-y-4" onSubmit={async e => {
          e.preventDefault(); if (busy) return;
          if (password !== confirm || password.length < 12 || new TextEncoder().encode(password).length > 72) return setError("Passwords must match and contain at least 12 characters and at most 72 UTF-8 bytes.");
          setBusy(true); setError("");
          try { await kassaPost("/api/auth/reset-password", { token, newPassword: password }); setDone(true); setToken(""); setPassword(""); setConfirm(""); window.history.replaceState(null, "", "/reset-password"); }
          catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to reset password."); }
          finally { setBusy(false); }
        }}>
          <p className="text-sm text-gray-500">Choose a new password of at least 12 characters.</p>
          <label className="block text-sm font-medium">New password<input className="mt-1 w-full rounded-lg border border-gray-200 p-3" type="password" autoComplete="new-password" required minLength={12} maxLength={72} value={password} onChange={e => setPassword(e.target.value)}/></label>
          <label className="block text-sm font-medium">Confirm password<input className="mt-1 w-full rounded-lg border border-gray-200 p-3" type="password" autoComplete="new-password" required minLength={12} maxLength={72} value={confirm} onChange={e => setConfirm(e.target.value)}/></label>
          <button disabled={busy} className="w-full rounded-lg bg-emerald-800 p-3 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Reset password"}</button>
        </form>}
      {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
      <div className="mt-6 flex gap-4 text-sm font-medium text-emerald-800"><Link href="/login">Back to login</Link>{!done && <Link href="/forgot-password">Request a new link</Link>}</div>
    </div>
  </main>;
}
