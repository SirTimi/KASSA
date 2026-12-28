"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { loadReferrals, referralLink, type ReferralSummary } from "@/lib/referral";

const cardClass = "rounded-xl border border-gray-200 bg-white p-4 sm:p-6";
const day = (iso: string) => new Date(iso).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" });

// Settings > Refer a business. Owner only: the server refuses anyone else.
export default function ReferralPanel({ businessId }: { businessId: string }) {
  const [summary, setSummary] = useState<ReferralSummary | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const refresh = useCallback(async (isCurrent: () => boolean = () => true) => {
    try {
      const result = await loadReferrals(businessId);
      if (isCurrent()) { setSummary(result); setError(""); }
    } catch (cause) {
      if (isCurrent()) setError(cause instanceof Error ? cause.message : "Your referral details could not be loaded.");
    }
  }, [businessId]);

  useEffect(() => {
    let active = true;
    const first = setTimeout(() => { void refresh(() => active); }, 0);
    return () => { active = false; clearTimeout(first); };
  }, [refresh]);

  const link = summary ? referralLink(window.location.origin, summary.code) : "";

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setError("Copying is blocked in this browser. Select the link and copy it yourself.");
    }
  }

  return (
    <>
      <section className={cardClass}>
        <h2 className="text-lg font-semibold text-gray-900">Refer a business</h2>
        <p className="mt-1 text-sm text-gray-600">
          Share your link with other business owners. When one of them signs up with it, their business appears below.
        </p>
        {error && <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {!summary && !error && <p role="status" className="mt-4 text-sm text-gray-500">Loading your referral link...</p>}
        {summary && <>
          <label htmlFor="referral-link" className="mt-5 block text-xs font-semibold uppercase tracking-wide text-gray-500">Your referral link</label>
          <div className="mt-2 flex min-w-0 flex-col gap-2 sm:flex-row">
            <input id="referral-link" readOnly value={link} onFocus={event => event.currentTarget.select()}
              className="w-full min-w-0 rounded-lg border border-gray-200 bg-gray-50 px-4 py-2.5 text-sm text-gray-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100"/>
            <button type="button" onClick={() => void copy()}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800">
              {copied ? <Check size={16}/> : <Copy size={16}/>} {copied ? "Copied" : "Copy link"}
            </button>
          </div>
          <p className="mt-2 text-xs text-gray-500">
            Your code is <span id="referral-code" className="font-semibold tracking-wider text-gray-800">{summary.code}</span>.
            It only counts for businesses that are new to KASSA and sign up on the website through this link.
          </p>
          <dl className="mt-5 grid grid-cols-2 gap-3">
            <div className="rounded-lg border border-gray-200 p-4">
              <dt className="text-xs text-gray-500">Signed up</dt>
              <dd id="referral-signed-up" className="mt-1 text-2xl font-bold text-gray-900">{summary.signedUp}</dd>
            </div>
            <div className="rounded-lg border border-gray-200 p-4">
              <dt className="text-xs text-gray-500">Paid for a plan</dt>
              <dd id="referral-subscribed" className="mt-1 text-2xl font-bold text-gray-900">{summary.subscribed}</dd>
            </div>
          </dl>
        </>}
      </section>

      {summary && (
        <section className={cardClass}>
          <h2 className="text-lg font-semibold text-gray-900">Businesses you referred</h2>
          {!summary.referrals.length && <p className="mt-3 text-sm text-gray-500">No one has signed up with your link yet.</p>}
          {!!summary.referrals.length && (
            <ul className="mt-3 divide-y divide-gray-100">
              {summary.referrals.map((item, index) => (
                <li key={index} className="flex items-center justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-gray-900">{item.businessName}</p>
                    <p className="text-xs text-gray-500">Joined {day(item.joinedAt)}</p>
                  </div>
                  <span className={"shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold " +
                    (item.subscribed ? "bg-emerald-50 text-emerald-800" : "bg-gray-100 text-gray-600")}>
                    {item.subscribed ? "Paid" + (item.firstPaidAt ? " " + day(item.firstPaidAt) : "") : "Free plan"}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {summary.signedUp > summary.referrals.length && (
            <p className="mt-3 text-xs text-gray-500">Showing the latest {summary.referrals.length} of {summary.signedUp}.</p>
          )}
        </section>
      )}
    </>
  );
}
