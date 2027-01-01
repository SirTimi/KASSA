"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Menu } from "lucide-react";
import KassaSidebar from "@/components/KassaSidebar";
import { kassaSend } from "@/lib/kassa-client";
import { SUPPORT_EMAIL, SUPPORT_EMAIL_LINK, SUPPORT_PHONE, SUPPORT_PHONE_LINK } from "@/lib/support-contact";

type SupportMessage = { id: string; body: string; createdAt: string; fromSupport: boolean; senderName: string };
type SupportThread = { id: string | null; status: string; messages: SupportMessage[] };
const suggestions = ["Refund a sale", "Printer issue", "Sync problem"] as const;

// The same conversation with Kassa support that the mobile app shows.
export default function HelpPage() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async (isCurrent: () => boolean = () => true) => {
    try {
      const response = await fetch("/api/support/my-thread", { cache: "no-store", credentials: "same-origin" });
      if (response.status === 401) { window.location.replace("/login"); return; }
      const thread = await response.json().catch(() => null) as SupportThread | null;
      if (!response.ok || !thread || !Array.isArray(thread.messages)) throw new Error("Support is unavailable right now.");
      if (isCurrent()) { setMessages(thread.messages); setError(""); }
    } catch (cause) {
      if (isCurrent()) setError(cause instanceof Error ? cause.message : "Support is unavailable right now.");
    } finally { if (isCurrent()) setLoading(false); }
  }, []);

  useEffect(() => {
    let active = true;
    const first = setTimeout(() => { void refresh(() => active); }, 0);
    // Replies from support arrive without a page reload.
    const timer = setInterval(() => { if (document.visibilityState === "visible") void refresh(() => active); }, 15000);
    return () => { active = false; clearTimeout(first); clearInterval(timer); };
  }, [refresh]);

  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages.length]);

  async function send(suggested?: string) {
    const text = (suggested ?? draft).trim();
    if (!text || sending) return;
    if (text.length > 1000) return setError("Keep your message under 1,000 characters.");
    setSending(true); setError("");
    try {
      await kassaSend("POST", "/api/support/message", { body: text });
      if (!suggested) setDraft("");
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Your message was not sent. Try again."); }
    finally { setSending(false); }
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <KassaSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)}/>
      <main className="flex min-h-screen flex-col lg:ml-[198px]">
        <header className="flex min-h-[80px] items-center gap-3 border-b border-gray-200 bg-white px-4 py-4 sm:px-6 lg:px-8">
          <button type="button" aria-label="Open menu" onClick={() => setSidebarOpen(true)} className="rounded-md p-1.5 text-gray-600 lg:hidden"><Menu size={22}/></button>
          <div>
            <h1 className="text-xl font-bold text-[#182033]">Help &amp; support</h1>
            <p className="text-xs text-gray-500">Messages go to the Kassa support team. Never share your password or a customer&apos;s card details.</p>
            <p className="mt-1 text-xs text-gray-600">You can also call <a className="font-semibold text-emerald-800 underline" href={SUPPORT_PHONE_LINK}>{SUPPORT_PHONE}</a> or email <a className="font-semibold text-emerald-800 underline" href={SUPPORT_EMAIL_LINK}>{SUPPORT_EMAIL}</a>.</p>
          </div>
        </header>
        <div className="flex w-full max-w-3xl flex-1 flex-col gap-4 p-4 sm:p-6 lg:p-8">
          {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          <section aria-live="polite" className="flex min-h-[320px] flex-1 flex-col gap-3 overflow-y-auto rounded-xl border border-gray-200 bg-white p-4">
            {loading && <p className="text-sm text-gray-500">Loading your conversation…</p>}
            {!loading && !messages.length && !error && (
              <p className="text-sm text-gray-500">No messages yet. Tell us what you need help with, or pick a topic below.</p>
            )}
            {messages.map((message) => (
              <div key={message.id} className={"max-w-[85%] rounded-xl px-3 py-2 text-sm " +
                (message.fromSupport ? "self-start bg-gray-100 text-gray-900" : "self-end bg-emerald-800 text-white")}>
                <p className="whitespace-pre-wrap break-words">{message.body}</p>
                <p className={"mt-1 text-[11px] " + (message.fromSupport ? "text-gray-500" : "text-white/80")}>
                  {message.fromSupport ? "Kassa support" : message.senderName} · {new Date(message.createdAt).toLocaleString("en-NG")}
                </p>
              </div>
            ))}
            <div ref={end}/>
          </section>
          {!messages.length && !loading && (
            <div className="flex flex-wrap gap-2">
              {suggestions.map((topic) => (
                <button key={topic} type="button" disabled={sending} onClick={() => void send(topic)}
                  className="rounded-full border border-gray-200 bg-white px-3 py-1.5 text-sm text-gray-700 disabled:opacity-50">{topic}</button>
              ))}
            </div>
          )}
          <form className="flex gap-3" onSubmit={(event) => { event.preventDefault(); void send(); }}>
            <label className="sr-only" htmlFor="support-message">Your message</label>
            <textarea id="support-message" rows={2} maxLength={1000} value={draft} disabled={sending}
              onChange={(event) => setDraft(event.target.value)} placeholder="Type your message"
              className="min-w-0 flex-1 resize-none rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-sm"/>
            <button disabled={sending || !draft.trim()}
              className="self-end rounded-lg bg-emerald-800 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
              {sending ? "Sending…" : "Send"}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
