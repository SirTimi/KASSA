"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import QRCode from "qrcode";
import { beginTwoStepSetup, confirmTwoStepSetup, verifyTwoStep } from "@/lib/admin-client";

const shell = "flex min-h-screen items-center justify-center bg-[#F8FAF9] p-4 text-[#172923]";
const card = "w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-sm";
const button = "w-full rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50";
const codeInput = "mt-1 w-full rounded-lg border border-gray-300 px-3 py-2.5 text-center text-lg tracking-[0.3em]";
const Problem = ({ children }: { children: ReactNode }) => <div role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{children}</div>;

/** First visit: link an authenticator app, prove it with a code, then save the recovery codes. */
export function TwoStepSetup({ email, onDone }: { email: string; onDone: () => void }) {
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const start = async () => {
    setBusy(true); setError("");
    try {
      const result = await beginTwoStepSetup();
      // The QR picture is drawn here in the browser; the secret is not sent anywhere else.
      setSetup({ secret: result.secret, qr: await QRCode.toDataURL(result.otpauthUrl, { margin: 1, width: 220 }) });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Setup could not be started."); }
    finally { setBusy(false); }
  };
  const confirm = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!/^\d{6}$/.test(code.replace(/\s/g, ""))) { setError("Enter the 6-digit code your app shows."); return; }
    setBusy(true); setError("");
    try { setRecoveryCodes((await confirmTwoStepSetup(code.replace(/\s/g, ""))).recoveryCodes); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The code could not be checked."); }
    finally { setBusy(false); }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText((recoveryCodes ?? []).join("\n")); setCopied(true); } catch { setCopied(false); }
  };

  if (recoveryCodes) return <main className={shell}><div className={card}>
    <h1 className="text-xl font-bold">Save your recovery codes</h1>
    <p className="mt-2 text-sm text-gray-700">If you lose your phone, each code below opens the admin panel once. They are shown only now. Keep them somewhere safe that is not this computer&apos;s screen: a password manager or paper.</p>
    <ul className="mt-4 grid grid-cols-2 gap-2 rounded-lg bg-gray-50 p-3 font-mono text-sm" data-testid="recovery-codes">
      {recoveryCodes.map(item => <li key={item}>{item}</li>)}
    </ul>
    <button type="button" onClick={() => void copy()} className="mt-3 rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-semibold text-gray-700">{copied ? "Copied" : "Copy codes"}</button>
    <label className="mt-4 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-emerald-800" checked={saved} onChange={event => setSaved(event.target.checked)}/>I have saved these codes</label>
    <button type="button" disabled={!saved} onClick={onDone} className={button + " mt-4"}>Continue to the admin panel</button>
  </div></main>;

  return <main className={shell}><div className={card}>
    <h1 className="text-xl font-bold">Set up two-step sign-in</h1>
    <p className="mt-2 text-sm text-gray-700">The KASSA admin panel needs a code from an authenticator app as well as your password. Use Google Authenticator, Microsoft Authenticator, Authy or a password manager.</p>
    <p className="mt-1 text-xs text-gray-500">Signed in as {email}</p>
    {!setup ? <button type="button" disabled={busy} onClick={() => void start()} className={button + " mt-5"}>{busy ? "Preparing…" : "Start setup"}</button> :
      <form onSubmit={confirm} className="mt-4">
        <p className="text-sm font-semibold">1. Scan this with your authenticator app</p>
        {/* eslint-disable-next-line @next/next/no-img-element -- a data: picture made in the browser; there is nothing for the image optimiser to fetch */}
        <img src={setup.qr} alt="QR code for your authenticator app" width={220} height={220} className="mx-auto mt-2 rounded-lg border border-gray-200"/>
        <p className="mt-2 text-xs text-gray-600">Cannot scan? Type this key into the app instead:</p>
        <p className="mt-1 break-all rounded bg-gray-50 p-2 font-mono text-sm" data-testid="setup-key">{setup.secret.replace(/(.{4})/g, "$1 ").trim()}</p>
        <label className="mt-4 block text-sm font-semibold" htmlFor="setup-code">2. Enter the 6-digit code it shows</label>
        <input id="setup-code" className={codeInput} inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} disabled={busy} onChange={event => setCode(event.target.value)}/>
        <button type="submit" disabled={busy} className={button + " mt-4"}>{busy ? "Checking…" : "Turn on two-step sign-in"}</button>
      </form>}
    {error && <Problem>{error}</Problem>}
  </div></main>;
}

/** Later visits: one code opens the panel in this browser for 12 hours. */
export function TwoStepPrompt({ email, onDone }: { email: string; onDone: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => { if (left !== null) { const timer = setTimeout(onDone, 3500); return () => clearTimeout(timer); } }, [left, onDone]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (code.trim().length < 6) { setError("Enter the 6-digit code from your authenticator app."); return; }
    setBusy(true); setError("");
    try {
      const result = await verifyTwoStep(code.trim());
      if (result.recoveryCodesLeft !== null) setLeft(result.recoveryCodesLeft); else onDone();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The code could not be checked."); setBusy(false); }
  };

  return <main className={shell}><div className={card}>
    <h1 className="text-xl font-bold">KASSA admin</h1>
    {left !== null ? <div role="status" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      Recovery code accepted. You have {left} {left === 1 ? "code" : "codes"} left. Opening the panel…
    </div> : <form onSubmit={submit}>
      <label className="mt-2 block text-sm text-gray-700" htmlFor="two-step-code">Enter the 6-digit code from your authenticator app.</label>
      <p className="mt-1 text-xs text-gray-500">Signed in as {email}</p>
      <input id="two-step-code" autoFocus className={codeInput + " mt-4"} autoComplete="one-time-code" maxLength={12} value={code} disabled={busy} onChange={event => setCode(event.target.value)}/>
      <button type="submit" disabled={busy} className={button + " mt-4"}>{busy ? "Checking…" : "Open the admin panel"}</button>
      <p className="mt-4 text-xs text-gray-600">Lost your phone? Enter one of your recovery codes instead, or ask a super admin to reset your two-step sign-in.</p>
    </form>}
    {error && <Problem>{error}</Problem>}
  </div></main>;
}
