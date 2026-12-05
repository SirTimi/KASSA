"use client";
import { useState } from "react";
import Link from "next/link";
import Logo from "@/components/logo";
import { kassaPost } from "@/lib/kassa-client";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  return <main className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
    <div className="w-full max-w-md rounded-xl border border-gray-200 bg-white p-7">
      <Logo/>
      <h1 className="mt-6 text-2xl font-bold text-gray-900">Forgot password?</h1>
      <p className="mt-2 text-sm text-gray-500">Enter your account email to receive a password reset link.</p>
      <form className="mt-6 space-y-4" onSubmit={async e => {
        e.preventDefault(); if (busy) return; setBusy(true); setError(""); setMessage("");
        try { const result = await kassaPost<{ message: string }>("/api/auth/forgot-password", { email: email.trim() }); setMessage(result.message); }
        catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to request a reset."); }
        finally { setBusy(false); }
      }}>
        <label className="block text-sm font-medium">Email address<input className="mt-1 w-full rounded-lg border border-gray-200 p-3" type="email" autoComplete="email" required maxLength={254} value={email} onChange={e => setEmail(e.target.value)}/></label>
        <button disabled={busy} className="w-full rounded-lg bg-emerald-800 p-3 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Sending…" : "Send reset link"}</button>
      </form>
      {message && <p role="status" className="mt-4 text-sm text-emerald-800">{message}</p>}
      {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
      <Link href="/login" className="mt-6 inline-block text-sm font-medium text-emerald-800">Back to login</Link>
    </div>
  </main>;
}
