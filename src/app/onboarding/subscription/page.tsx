"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Check, CreditCard, RefreshCw } from "lucide-react";
import { beginSubscription, loadBilling, verifySubscription, type BillingCycle, type BillingStatus } from "@/lib/kassa-billing";
import { loadAccess } from "@/lib/kassa-permissions";
import styles from "./subscription.module.css";

const cycles: { code: BillingCycle; label: string }[] = [
  { code: "monthly", label: "Monthly" },
  { code: "quarterly", label: "Quarterly" },
  { code: "annual", label: "Annually" },
];
const money = (kobo: number) => "₦" + (kobo / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 });

export default function OnboardingSubscriptionPage() {
  const [businessId, setBusinessId] = useState("");
  const [billing, setBilling] = useState<BillingStatus | null>(null);
  const [cycle, setCycle] = useState<BillingCycle>("monthly");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const flight = useRef(false);
  const sequence = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    setLoading(true);
    setError("");
    setBilling(null);
    setBusinessId("");
    try {
      const id = new URLSearchParams(window.location.search).get("businessId");
      if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new Error("No business was selected. Open Settings to manage your subscription.");
      const memberships = await loadAccess();
      const business = memberships.find(item => item.id === id && item.myRole === "Owner");
      if (!business) throw new Error("Only the business owner can choose a subscription.");
      const data = await loadBilling(id);
      if (request !== sequence.current) return;
      // Match the existing settings and checkout-return business context.
      try {
        const selected = localStorage.getItem("selectedBranchId");
        const branch = business.branches.find(item => item.id === selected && item.isActive) ?? business.branches.find(item => item.isActive);
        if (branch) {
          localStorage.setItem("selectedBranchId", branch.id);
          localStorage.setItem("selectedBranch", branch.name);
        }
      } catch { /* Billing itself is always scoped by the verified business ID. */ }
      setBusinessId(id);
      setBilling(data);
    } catch (cause) {
      if (request === sequence.current) setError(cause instanceof Error ? cause.message : "Could not load subscription plans.");
    } finally {
      if (request === sequence.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const counter = sequence;
    const timer = setTimeout(() => { void refresh(); }, 0);
    // Bumping the counter makes any load still in flight ignore its answer.
    return () => { clearTimeout(timer); counter.current++; };
  }, [refresh]);

  async function purchase(planCode: string) {
    if (flight.current || !businessId || !billing?.configured) return;
    flight.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await beginSubscription(businessId, planCode);
      window.location.assign(result.authorizationUrl);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start checkout. Check billing status before trying again.");
      flight.current = false;
      setBusy(false);
      // Require an explicit refresh before a new checkout after an ambiguous failure.
      setBilling(null);
    }
  }

  async function verifyPending() {
    if (flight.current || !businessId || !billing?.pending) return;
    flight.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await verifySubscription(businessId, billing.pending.reference);
      await refresh();
      setMessage(result.status === "SUCCEEDED" ? "Payment verified. Check your current subscription below." : "Payment status: " + result.status + ". No new paid period has been confirmed.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not verify payment.");
    } finally { flight.current = false; setBusy(false); }
  }

  const plans = billing?.plans.filter(plan => plan.billingCycle === cycle) ?? [];

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link href="/" className={styles.brand}><Image src="/logo.png" alt="" width={34} height={34} unoptimized />KASSA</Link>
        <span>Step 5 of 5</span>
      </header>
      <div className={styles.progress} role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={5} aria-valuenow={5}>{Array.from({ length: 5 }, (_, index) => <span key={index} />)}</div>
      <section className={styles.content}>
        <div className={styles.intro}>
          <span className={styles.icon}><CreditCard size={24} strokeWidth={1.7} /></span>
          <h1>Choose a plan for your business.</h1>
          <p>Your business setup is complete. Start free or choose the subscription that matches your team and locations.</p>
        </div>
        {loading && <p role="status" className={styles.notice}>Loading subscription plans…</p>}
        {error && <p role="alert" className={styles.error}>{error}</p>}
        {message && <p role="status" className={styles.notice}>{message}</p>}
        {billing && <>
          <div className={styles.free}>
            <div><h2>{billing.subscription.status === "ACTIVE" ? "Your current subscription" : "Start with Free"}</h2>
              <p>{billing.subscription.status === "ACTIVE" ? billing.subscription.planName : "₦0 · One branch, owner account only. Upgrade anytime."}</p>
              {!billing.featureRestrictionsEnabled && <p className={styles.small}>Plan restrictions are not yet enforced during rollout.</p>}
            </div>
            <Link href="/dashboard" className={styles.primary}>{billing.subscription.status === "ACTIVE" ? "Go to dashboard" : "Continue free"} <ArrowRight size={17} /></Link>
          </div>
          {!billing.configured && <p className={styles.notice}>Paid subscriptions are not available yet. You can continue free and upgrade later in Settings → Subscription &amp; Billing.</p>}
          {billing.environment === "test" && <p className={styles.notice}>Sandbox checkout only. No real funds are charged.{billing.entitlementEnvironment === "live" ? " Test payments do not activate a production subscription." : ""}</p>}
          {billing.pending && <div className={styles.notice}>
            <strong>Payment awaiting verification: {billing.pending.planName}</strong>
            <p>Verify it if you have paid. Choosing a different plan below replaces this unpaid invoice.</p>
            <button type="button" className={styles.secondary} disabled={busy} onClick={() => void verifyPending()}>Verify existing payment</button>
            {" "}<Link href="/settings?billing=return" className={styles.textLink}>Manage pending checkout</Link>
          </div>}
          <div className={styles.cycles} role="group" aria-label="Billing period">
            {cycles.map(item => <button type="button" key={item.code} aria-pressed={cycle === item.code} onClick={() => setCycle(item.code)} disabled={busy}>{item.label}{item.code !== "monthly" && <small>Save {billing.plans.find(plan => plan.billingCycle === item.code)?.discountPercent ?? 0}%</small>}</button>)}
          </div>
          <div className={styles.plans}>
            {plans.map(plan => <article key={plan.code} className={styles.plan}>
              <h2>{plan.tierName || plan.name}</h2>
              <div className={styles.price}>{money(plan.amountKobo)}</div>
              <p className={styles.small}>For {plan.durationDays} days · manual renewal</p>
              <ul>
                <li><Check size={16} />{plan.entitlement.maxBranches} {plan.entitlement.maxBranches === 1 ? "branch" : "branches"}</li>
                <li><Check size={16} />{plan.entitlement.maxStaff} staff, excluding owner</li>
                <li><Check size={16} />Customer management</li>
                <li><Check size={16} />Reports and gross profit</li>
                <li><Check size={16} />Business data export</li>
              </ul>
              <button type="button" className={styles.secondary} disabled={busy || !billing.configured} onClick={() => void purchase(plan.code)}>{busy ? "Please wait…" : !billing.configured ? "Coming soon" : "Choose " + (plan.tierName || plan.name)}</button>
            </article>)}
          </div>
          {!plans.length && <p className={styles.notice}>No plans are available for this billing period.</p>}
          <p className={styles.small}>A plan becomes active once KASSA has confirmed your payment. Renewing adds time after your current period; upgrading to a bigger plan starts at once, with credit for unused time. All prices are in Nigerian naira.</p>
        </>}
        <div className={styles.footer}>
          <button className={styles.textLink} type="button" onClick={() => void refresh()} disabled={loading || busy}><RefreshCw size={15} /> Refresh plans</button>
          <Link href="/dashboard" className={styles.textLink}>Go to dashboard <ArrowRight size={17} /></Link>
        </div>
      </section>
    </main>
  );
}
