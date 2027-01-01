"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight, ArrowUpRight, ChartColumn, Check, ChevronDown, LayoutDashboard,
  Menu, Package, ShoppingCart, Store, Users, Wallet, WifiOff, X,
} from "lucide-react";
import Logo from "@/components/logo";
import type { PublicFeature, PublicPricing } from "@/lib/public-plans";
import { SUPPORT_EMAIL, SUPPORT_EMAIL_LINK, SUPPORT_PHONE, SUPPORT_PHONE_LINK } from "@/lib/support-contact";
import styles from "./landing.module.css";

const navigation = [
  { name: "Features", href: "#features" },
  { name: "Business types", href: "#businesses" },
  { name: "How it works", href: "#how-it-works" },
  { name: "Pricing", href: "#pricing" },
];

const benefits = [
  { icon: ShoppingCart, title: "Faster sales", detail: "Checkout and receipts" },
  { icon: Package, title: "Inventory control", detail: "Track and restock products" },
  { icon: ChartColumn, title: "Business insights", detail: "Understand your numbers" },
  { icon: Users, title: "Staff & branches", detail: "Manage people and locations" },
  { icon: WifiOff, title: "Offline cash sales", detail: "Keep selling on prepared devices" },
];

const industries = [
  { name: "Supermarkets", image: "supermarket.webp", detail: "Keep busy checkouts and stock records organised." },
  { name: "Pharmacies", image: "pharmacy.webp", detail: "Manage your product catalogue and daily sales." },
  { name: "Boutiques", image: "boutique.webp", detail: "Track your collection, stock and transactions." },
  { name: "Retail stores", image: "retail-shop.webp", detail: "See what sells and what needs restocking." },
];

const features = [
  { name: "Point of sale", icon: ShoppingCart, headline: "Make every sale count.", description: "Find products by barcode or name, record a sale, apply discounts and issue a receipt. Your stock is updated when a sale is confirmed.", points: ["Record cash, transfer and terminal payments", "Generate receipts and view transaction history"] },
  { name: "Inventory", icon: Package, headline: "Know what is on your shelves.", description: "Keep an organised catalogue and see stock by branch. Record restocks and make audited corrections when physical counts change.", points: ["Track product quantities and low stock", "Manage prices, categories and barcodes"] },
  { name: "Expenses", icon: Wallet, headline: "See where your money goes.", description: "Record business expenses and attach receipts. Review spending by category and period to keep your operating costs in sight.", points: ["Record and categorise expenses", "Keep supporting receipts in one place"] },
  { name: "Reports & insights", icon: ChartColumn, headline: "Make decisions with better numbers.", description: "Review recorded sales, revenue and estimated gross profit. Understand how your products and branches are performing.", points: ["Review sales by date and branch", "See estimated gross profit with recorded product costs"] },
  { name: "Staff & branches", icon: Users, headline: "Grow without losing track.", description: "Give your team the access they need, manage branches from one account and keep each location's inventory separate.", points: ["Assign staff roles and branch access", "Manage multiple locations on eligible plans"] },
  { name: "Offline selling", icon: WifiOff, headline: "Keep selling, even offline.", description: "Record cash sales on a prepared device when your connection drops. KASSA retries synchronisation when you're back online.", points: ["Save cash sales on your device", "Review stock or price conflicts before syncing"] },
];

// What each plan is for. Names, prices, limits and features come from the API
// (set in the admin panel), so nothing below can drift from what is charged.
const planDescriptions: Record<string, string> = {
  starter: "For one shop and a small team.",
  growth: "For a growing business.",
  business: "For established retail operations.",
  enterprise: "For larger, multi-location teams.",
};
const featureLines: { key: PublicFeature; label: string }[] = [
  { key: "customers", label: "Customer management" },
  { key: "reports", label: "Reports" },
  { key: "grossProfit", label: "Gross-profit overview" },
  { key: "dataExport", label: "Business data export" },
];
const count = (n: number, one: string, many: string) => n + " " + (n === 1 ? one : many);

const questions = [
  ["What is KASSA?", "KASSA is a business management platform for retailers. It brings sales, inventory, expenses, customer records, staff and reporting into one workspace."],
  ["Does KASSA receive my customers' payments?", "No. Customers pay your business directly, whether by cash, bank transfer or your own POS terminal. Your staff confirm the payment in KASSA. KASSA does not hold merchant funds or independently verify bank transfers."],
  ["Can I sell without internet access?", "Yes, for cash sales on a device that has been prepared online with a fresh catalogue. Saved sales are uploaded when you reconnect. Some stock or price conflicts may need review."],
  ["Can I manage more than one branch?", "Yes. The number of branches depends on the plan you choose; the current limits are listed under Pricing. Staff permissions and branch assignments help control access."],
  ["How do subscriptions work?", "The listed plans are priced in naira, with monthly, quarterly and annual terms. You pay online from Billing in your account. Renewals are manual, so nothing is charged without you."],
  ["How do I get support?", "Sign in to your KASSA account and open Support to send a message to the support team."],
];

const money = (amount: number) => "₦" + amount.toLocaleString("en-NG", { maximumFractionDigits: 2 });

function DashboardPreview({ compact = false }: { compact?: boolean }) {
  return (
    <div className={compact ? styles.heroDashboard : styles.dashboardPreview} aria-label="Illustrative KASSA dashboard with sample business data">
      <div className={styles.previewSidebar}>
        <strong>KASSA</strong>
        {[
          { icon: LayoutDashboard, label: "Home" },
          { icon: ShoppingCart, label: "Sales" },
          { icon: Package, label: "Inventory" },
          { icon: ChartColumn, label: "Reports" },
          { icon: Users, label: "Staff" },
        ].map(({ icon: Icon, label }, i) => (
          <div key={label} className={i === 0 ? styles.previewActive : ""}><Icon size={13} /><span>{label}</span></div>
        ))}
      </div>
      <div className={styles.previewMain}>
        <div className={styles.previewTop}><div><strong>Business overview</strong><small>Main branch</small></div><span>Sample data</span></div>
        <div className={styles.previewStats}>
          <div><small>Today&apos;s sales</small><strong>₦248,500</strong></div>
          <div><small>Gross profit</small><strong>₦76,400</strong></div>
        </div>
        <div className={styles.previewChart}>
          <div><strong>Sales this week</strong><small>NGN</small></div>
          <div className={styles.bars}>
            {[38, 58, 47, 75, 65, 81, 95].map((h, i) => <div key={i}><span style={{ height: h + "%" }} /><small>{["M", "T", "W", "T", "F", "S", "S"][i]}</small></div>)}
          </div>
        </div>
      </div>
    </div>
  );
}

function FeaturePreview({ index }: { index: number }) {
  if (index === 3) return <DashboardPreview />;
  const content = [
    { title: "New sale", subtitle: "Cash checkout", headings: ["Product", "Qty", "Amount"], rows: [["Rice, 1kg", "2", "₦3,000"], ["Cooking oil", "1", "₦2,500"], ["Detergent", "1", "₦1,200"]], bottomLabel: "Total", bottomValue: "₦6,700" },
    { title: "Products & inventory", subtitle: "Main branch", headings: ["Product", "SKU", "Stock"], rows: [["Rice, 1kg", "RIC-01", "128"], ["Cooking oil", "OIL-02", "64"], ["Detergent", "DET-03", "8 · Low"]], bottomLabel: "Products shown", bottomValue: "3" },
    { title: "Expenses", subtitle: "This month", headings: ["Description", "Category", "Amount"], rows: [["Shop rent", "Rent", "₦120,000"], ["Power supply", "Utilities", "₦25,000"], ["Delivery", "Transport", "₦8,000"]], bottomLabel: "Total expenses", bottomValue: "₦153,000" },
    null,
    { title: "Staff & branches", subtitle: "Team access", headings: ["Staff", "Role", "Branch"], rows: [["Ada", "Owner", "All"], ["Tunde", "Cashier", "Main"], ["Ngozi", "Cashier", "Ikeja"]], bottomLabel: "Team members", bottomValue: "3" },
    { title: "Offline sales", subtitle: "Saved on this device", headings: ["Sale", "Amount", "Status"], rows: [["Cash sale 01", "₦4,500", "Pending"], ["Cash sale 02", "₦2,800", "Pending"], ["Cash sale 03", "₦6,700", "Synced"]], bottomLabel: "Awaiting sync", bottomValue: "2 sales" },
  ][index];
  if (!content) return null;
  return (
    <div className={styles.featureTable} aria-label="Illustrative KASSA workspace with sample data">
      <div className={styles.featureTableHead}><div><strong>{content.title}</strong><small>{content.subtitle}</small></div><span>Sample data</span></div>
      <table><thead><tr>{content.headings.map(h => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{content.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{index === 5 && j === 2 ? <span className={v === "Synced" ? styles.syncedStatus : styles.pendingStatus}><span />{v}</span> : v}</td>)}</tr>)}</tbody>
      </table>
      <div className={styles.featureTableTotal}><span>{content.bottomLabel}</span><strong>{content.bottomValue}</strong></div>
    </div>
  );
}

export default function LandingPage({ pricing }: { pricing: PublicPricing | null }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeFeature, setActiveFeature] = useState(0);
  const [cycle, setCycle] = useState(0);
  const feature = features[activeFeature];
  const billing = pricing ? pricing.cycles[Math.min(cycle, pricing.cycles.length - 1)] : null;

  return (
    <div className={styles.page} id="top">
      <a className={styles.skip} href="#main">Skip to content</a>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Logo height={34} width={128} />
          <nav className={styles.desktopNav} aria-label="Main navigation">
            {navigation.map(link => <a key={link.href} href={link.href}>{link.name}</a>)}
          </nav>
          <div className={styles.headerActions}>
            <Link className={styles.login} href="/login">Log in</Link>
            <Link className={styles.primary} href="/sign-up">Get started <ArrowRight size={17} /></Link>
          </div>
          <button className={styles.menuButton} aria-label={menuOpen ? "Close menu" : "Open menu"} aria-expanded={menuOpen} aria-controls="mobile-navigation" onClick={() => setMenuOpen(v => !v)}>{menuOpen ? <X /> : <Menu />}</button>
        </div>
        {menuOpen && <nav id="mobile-navigation" className={styles.mobileNav} aria-label="Mobile navigation">
          {navigation.map(link => <a key={link.href} href={link.href} onClick={() => setMenuOpen(false)}>{link.name}</a>)}
          <Link href="/login">Log in</Link>
          <Link className={styles.primary} href="/sign-up">Get started <ArrowRight size={17} /></Link>
        </nav>}
      </header>

      <main id="main">
        <section className={styles.hero}>
          <div className={styles.heroCopy}>
            <p className={styles.eyebrow}><span /> Retail management for Nigerian businesses</p>
            <h1>Your entire business.<br /><span>Under control.</span></h1>
            <p className={styles.heroDescription}>Make sales, keep stock in check, track expenses and manage your team. Everything you need to run your retail business, in one place.</p>
            <div className={styles.heroActions}>
              <Link className={styles.primary} href="/sign-up">Get started free <ArrowRight size={20} /></Link>
              <a className={styles.secondary} href="#how-it-works">See how it works <ArrowRight size={18} /></a>
            </div>
            <p className={styles.heroNote}><Check size={17} /> Start with one store. Grow at your own pace.</p>
          </div>
          <div className={styles.heroVisual}>
            <Image src="/landing/retail-owner.webp" alt="Illustrative portrait of a retail shop owner wearing a green apron in a well-stocked shop" width={1440} height={1080} sizes="(max-width: 850px) 100vw, 55vw" priority className={styles.heroPhoto} />
            <DashboardPreview compact />
          </div>
        </section>

        <section className={styles.benefits} aria-label="What KASSA helps you do">
          <div className={styles.benefitInner}>
            {benefits.map(({ icon: Icon, title, detail }) => <div className={styles.benefit} key={title}>
              <span className={styles.benefitIcon}><Icon size={23} strokeWidth={1.8} /></span>
              <div><strong>{title}</strong><p>{detail}</p></div>
            </div>)}
          </div>
        </section>

        <section className={styles.section} id="businesses">
          <div className={styles.sectionIntro}>
            <div><p className={styles.sectionLabel}>Built for retail</p><h2>Different businesses.<br />One clearer way to run them.</h2></div>
            <p>Whether you manage a neighbourhood shop or several locations, KASSA brings the everyday work of running a store into one workspace.</p>
          </div>
          <div className={styles.industryGrid}>
            {industries.map(industry => <article className={styles.industry} key={industry.name}>
              <div className={styles.industryPhoto}><Image src={"/landing/" + industry.image} alt="" width={188} height={88} sizes="(max-width: 600px) 50vw, 280px" /></div>
              <div className={styles.industryCopy}><h3>{industry.name}</h3><p>{industry.detail}</p></div>
            </article>)}
          </div>
        </section>

        <section className={styles.featureSection} id="features">
          <div className={styles.section}>
            <div className={styles.featureIntro}>
              <p className={styles.sectionLabel}>Your daily operations</p>
              <h2>Less busywork. More time for business.</h2>
              <p>Everything you need to run your store, from checkout to stock management.</p>
            </div>
            <div className={styles.featureLayout}>
              <div className={styles.featureNav} role="group" aria-label="Explore features">
                {features.map(({ name, icon: Icon }, i) => <button key={name} type="button" aria-pressed={activeFeature === i} onClick={() => setActiveFeature(i)} className={activeFeature === i ? styles.featureSelected : ""}><Icon size={20} strokeWidth={1.8} /><span>{name}</span></button>)}
              </div>
              <div className={styles.featureContent}>
                <div className={styles.featureWords} aria-live="polite">
                  <h3>{feature.headline}</h3><p>{feature.description}</p>
                  <ul>{feature.points.map(point => <li key={point}><Check size={17} />{point}</li>)}</ul>
                </div>
                <div className={styles.featureVisual}>
                  <FeaturePreview index={activeFeature} />
                </div>
              </div>
            </div>
            <p className={styles.demoCaption}>Product illustrations use sample data. Actual screens and available features depend on account permissions and plan.</p>
          </div>
        </section>

        <section className={styles.section} id="how-it-works">
          <div className={styles.sectionIntro}><div><p className={styles.sectionLabel}>Getting started</p><h2>From setup to your first sale.</h2></div><p>A straightforward process for getting your business organised.</p></div>
          <div className={styles.steps}>
            {[
              { icon: Users, title: "Create your account", detail: "Register and set up your business and first location." },
              { icon: Package, title: "Add your products", detail: "Build your catalogue, set prices and record opening stock." },
              { icon: Store, title: "Start selling", detail: "Record transactions and review how your business is doing." },
            ].map(({ icon: Icon, title, detail }, i) => <article key={title} className={styles.step}><div className={styles.stepTop}><Icon size={28} strokeWidth={1.6} /><span>0{i + 1}</span></div><h3>{title}</h3><p>{detail}</p></article>)}
          </div>
        </section>

        <section className={styles.pricingSection} id="pricing">
          <div className={styles.section}>
            <div className={styles.sectionIntro}>
              <div><p className={styles.sectionLabel}>Pricing</p><h2>Room to grow.</h2></div>
              <p>Start with the free owner-only tier, or choose a paid plan based on the number of branches and staff you need.</p>
            </div>
            {pricing && billing ? <>
              <div className={styles.pricingControls}>
                <div className={styles.cycleToggle} role="group" aria-label="Billing period">
                  {pricing.cycles.map((c, i) => <button key={c.code} type="button" aria-pressed={c === billing} className={c === billing ? styles.cycleSelected : ""} onClick={() => setCycle(i)}>{c.label}{c.discountPercent > 0 && <span>−{c.discountPercent}%</span>}</button>)}
                </div>
                <span>All prices in Nigerian naira.</span>
              </div>
              <div className={styles.planGrid}>
                {pricing.tiers.map(plan => <article key={plan.code} className={styles.plan}>
                  <h3>{plan.name}</h3><p>{planDescriptions[plan.code] ?? ""}</p>
                  <div className={styles.price}><strong>{money(plan.monthlyKobo * billing.months * (100 - billing.discountPercent) / 10000)}</strong><span> / {billing.durationDays} days</span></div>
                  <ul>
                    <li><Check size={16} />{count(plan.maxBranches, "branch", "branches")}</li>
                    <li><Check size={16} />{plan.maxStaff} staff, {plan.ownerIncluded ? "including" : "excluding"} owner</li>
                    {featureLines.filter(line => plan.features[line.key]).map(line => <li key={line.key}><Check size={16} />{line.label}</li>)}
                  </ul>
                  <Link className={styles.planButton} href="/sign-up">Create an account <ArrowRight size={16} /></Link>
                </article>)}
              </div>
              <p className={styles.pricingNote}>Free tier: {count(pricing.free.maxBranches, "branch", "branches")}, {pricing.free.ownerIncluded && pricing.free.maxStaff === 1 ? "owner only" : pricing.free.maxStaff + " staff"}. Limits and features vary by plan. Renewals are manual: you choose when to pay for the next period.</p>
            </> : <p className={styles.pricingNote}>Current prices could not be loaded just now. <Link href="/sign-up">Create a free account</Link> to see the plans in Billing, or reload this page.</p>}
          </div>
        </section>

        <section className={styles.section} id="faq">
          <div className={styles.faqLayout}>
            <div><p className={styles.sectionLabel}>Good to know</p><h2>Frequently asked<br />questions.</h2><p className={styles.faqIntro}>A few things to know before getting started.</p></div>
            <div className={styles.faqList}>
              {questions.map(([question, answer]) => <details key={question}><summary>{question}<ChevronDown size={19} /></summary><p>{answer}</p></details>)}
            </div>
          </div>
        </section>

        <section className={styles.closing}>
          <div><h2>Run your business with confidence.</h2><p>Get organised, start selling and see your business more clearly.</p></div>
          <Link href="/sign-up" className={styles.closingButton}>Get started free <ArrowRight size={20} /></Link>
        </section>
      </main>

      <footer className={styles.footer}>
        <div className={styles.footerMain}>
          <div><Logo height={32} width={120} /><p>Business management software<br />for Nigerian retailers.</p></div>
          <div><h3>Product</h3><a href="#features">Features</a><a href="#businesses">Business types</a><a href="#pricing">Pricing</a></div>
          <div><h3>Get started</h3><a href="#how-it-works">How it works</a><Link href="/sign-up">Create account</Link><Link href="/login">Log in</Link></div>
          <div><h3>Help</h3><a href={SUPPORT_PHONE_LINK}>{SUPPORT_PHONE}</a><a href={SUPPORT_EMAIL_LINK}>{SUPPORT_EMAIL}</a><a href="#faq">Frequently asked questions</a><Link href="/login">Sign in for support <ArrowUpRight size={13} /></Link><Link href="/privacy">Privacy Policy</Link><Link href="/terms">Terms of Use</Link><Link href="/delete-account">Delete account</Link></div>
        </div>
        <div className={styles.footerBottom}><span>© {new Date().getFullYear()} KASSA.</span><span>Made for Nigerian businesses.</span><a href="#top">Back to top ↑</a></div>
      </footer>
    </div>
  );
}
