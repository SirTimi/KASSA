"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, InputHTMLAttributes, ReactNode } from "react";
import Image from "next/image";
import { useStoredString } from "@/lib/browser-state";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Building2, Check, CreditCard, Info, Landmark, MapPin, Plus, Store, Users, X } from "lucide-react";
import styles from "./onboarding.module.css";
import { KassaRequestError, kassaPost } from "@/lib/kassa-client";
import { clearReferral, storedReferral } from "@/lib/referral";
import { needsEmailVerification } from "@/lib/email-verification";

type StaffMember = { fullName: string; role: string; phone: string };
type Branch = { name: string; address: string; phone: string };

const steps = [
  { label: "Business details", short: "Business", icon: Store, title: "Tell us about your business", description: "These details help personalise your workspace and receipts.", tip: "Use the name your customers recognise. You can update your business information later." },
  { label: "Store locations", short: "Branches", icon: MapPin, title: "Set up your main store", description: "Create your first branch before choosing a subscription.", tip: "Your business starts with one branch. Choose a plan that includes more locations to add them after setup." },
  { label: "Receiving account", short: "Bank account", icon: Landmark, title: "Add a receiving account", description: "Enter the Nigerian bank account your customers pay into, or leave it blank for now.", tip: "Payments go directly to your business. KASSA records staff-confirmed payments; it does not hold your money." },
  { label: "Your team", short: "Team", icon: Users, title: "Set up your team", description: "Save staff details now, or invite your team from the dashboard later.", tip: "Staff details saved here are drafts. No account or invitation is created until you invite them from Staff & branches." },
  { label: "Subscription", short: "Plan", icon: CreditCard, title: "Choose your plan", description: "Choose a plan or continue free.", tip: "You can upgrade later from Settings." },
];

function Field({ label, id, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; id: string }) {
  return <div className={styles.field}><label htmlFor={id}>{label}</label><input id={id} {...props} /></div>;
}

function Select({ label, id, value, onChange, children }: { label: string; id: string; value: string; onChange: (value: string) => void; children: ReactNode }) {
  return <div className={styles.field}><label htmlFor={id}>{label}</label><select id={id} value={value} onChange={event => onChange(event.target.value)}>{children}</select></div>;
}

const businessTypes = [
  "Pharmacy",
  "Retail store",
  "Restaurant / Food",
  "Salon & Spa",
  "Supermarket",
  "Other",
];

const roles = ["Cashier", "Branch manager", "Admin", "Owner"];

const ONBOARDING_REQUEST_KEY = "kassa_onboarding_request";
/** One key per business setup, kept for this tab until the setup succeeds. */
function onboardingRequestId(): string {
  try {
    const saved = sessionStorage.getItem(ONBOARDING_REQUEST_KEY);
    if (saved && /^[0-9a-f-]{36}$/i.test(saved)) return saved;
    const created = crypto.randomUUID();
    sessionStorage.setItem(ONBOARDING_REQUEST_KEY, created);
    return created;
  } catch {
    return crypto.randomUUID();
  }
}

export default function OnboardingPage() {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const originalUser = useRef<{ id: string; email: string } | null>(null);
  const [sessionState, setSessionState] = useState<"checking" | "ready" | "expired" | "different" | "unavailable" | "verification">("checking");
  const [accountEmail, setAccountEmail] = useState("");
  const checkSequence = useRef(0);

  const checkSession = useCallback(async () => {
    const sequence = ++checkSequence.current;
    setSessionState("checking");
    try {
      const response = await fetch("/api/auth/me", { cache: "no-store", credentials: "same-origin" });
      if (sequence !== checkSequence.current) return;
      if (response.status === 401) { setSessionState("expired"); return; }
      if (!response.ok) { setSessionState("unavailable"); return; }
      const profile: unknown = await response.json();
      if (sequence !== checkSequence.current) return;
      if (!profile || typeof profile !== "object" || !("id" in profile) || typeof profile.id !== "string" ||
          !("email" in profile) || typeof profile.email !== "string") {
        setSessionState("unavailable");
        return;
      }
      if (originalUser.current && originalUser.current.id !== profile.id) {
        setSessionState("different");
        return;
      }
      originalUser.current = { id: profile.id, email: profile.email };
      setAccountEmail(profile.email);
      if (needsEmailVerification(profile)) { setSessionState("verification"); return; }
      setSessionState("ready");
      setError("");
    } catch {
      if (sequence === checkSequence.current) setSessionState("unavailable");
    }
  }, []);

  useEffect(() => {
    const counter = checkSequence;
    const timer = setTimeout(() => { void checkSession(); }, 0);
    // Bumping the counter makes any check still in flight ignore its answer.
    return () => { clearTimeout(timer); counter.current++; };
  }, [checkSession]);
  const current = steps[step - 1];
  const StepIcon = current.icon;

  // Step 1
  const rawPrefill = useStoredString("session", "kassa_onboarding_prefill");
  let prefill: Record<string, unknown> = {};
  try { const data = JSON.parse(rawPrefill ?? "{}"); if (data && typeof data === "object") prefill = data; } catch {}
  const [nameEdit, setBusinessName] = useState<string | null>(null);
  const [typeEdit, setBusinessType] = useState<string | null>(null);
  const businessName = nameEdit ?? (typeof prefill.businessName === "string" ? prefill.businessName : "");
  const businessType = typeEdit ?? (typeof prefill.businessType === "string" ? prefill.businessType : "");
  const [registeredName, setRegisteredName] = useState("");
  const [staffCount, setStaffCount] = useState("");

  // Step 2
  const [branches, setBranches] = useState<Branch[]>([
    { name: "", address: "", phone: "" },
  ]);

  // Step 3
  const [settlementBank, setSettlementBank] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [accountName, setAccountName] = useState("");

  // Step 4
  const [staff, setStaff] = useState<StaffMember[]>([
    { fullName: "", role: "Cashier", phone: "" },
  ]);

  const updateBranch = (index: number, field: keyof Branch, value: string) => {
    const next = [...branches];
    next[index][field] = value;
    setBranches(next);
  };

  const addStaff = () =>
    setStaff(current => current.length < 50 ? [...current, { fullName: "", role: "Cashier", phone: "" }] : current);

  const updateStaff = (index: number, field: keyof StaffMember, value: string) => {
    const next = [...staff];
    next[index][field] = value;
    setStaff(next);
  };

  const validateStep = (): string | null => {
    if (step === 1 && !businessName.trim()) return "Enter your business name.";
    if (step === 2) {
      if (branches.some((branch) => !branch.name.trim())) return "Enter a name for each branch.";
      if (new Set(branches.map((branch) => branch.name.trim().toLowerCase())).size !== branches.length) {
        return "Each branch needs a different name.";
      }
    }
    if (step === 3 && accountNumber && !/^\d{10}$/.test(accountNumber)) {
      return "Account number must contain exactly 10 digits.";
    }
    if (step === 3 && accountNumber && !settlementBank.trim()) return "Enter the business receiving bank name.";
    if (step === 3 && accountNumber && !accountName.trim()) return "Enter the account holder name.";
    return null;
  };

  const handleContinue = () => {
    const issue = validateStep();
    if (issue) {
      setError(issue);
      return;
    }
    setError("");
    setStep((current) => Math.min(4, current + 1));
    window.scrollTo({ top: 0 });
  };

  const handleFinish = async () => {
    if (inFlight.current || sessionState !== "ready" || !originalUser.current) return;
    if (!businessName.trim() || branches.some((branch) => !branch.name.trim())) {
      setError("Complete your business and branch details before finishing.");
      return;
    }
    if (accountNumber && (!/^\d{10}$/.test(accountNumber) || !settlementBank.trim() || !accountName.trim())) {
      setError("Enter the receiving bank, 10-digit account number and account holder name.");
      return;
    }
    setError("");
    inFlight.current = true;
    setSubmitting(true);
    try {
      const business = await kassaPost<{ id: string; branches: { id: string; name: string }[] }>("/api/businesses/onboarding", {
        expectedUserId: originalUser.current.id,
        // The same key is sent on every retry, so a slow first attempt that
        // did succeed is returned instead of creating a second business.
        clientRequestId: onboardingRequestId(),
        referralCode: storedReferral() ?? undefined,
        businessName: businessName.trim(),
        businessType: businessType || undefined,
        registeredName: registeredName.trim() || undefined,
        ...(staffCount ? { staffCount: Number(staffCount) } : {}),
        branches: branches.map((branch) => ({
          name: branch.name.trim(),
          address: branch.address.trim() || undefined,
          phone: branch.phone.trim() || undefined,
        })),
        settlementBank: settlementBank.trim() || undefined,
        accountNumber: accountNumber || undefined,
        accountName: accountName.trim() || undefined,
        staff: staff.filter((member) => member.fullName.trim()).map((member) => ({
          fullName: member.fullName.trim(),
          role: member.role,
          phone: member.phone.trim() || undefined,
        })),
      });
      try { sessionStorage.removeItem("kassa_onboarding_prefill"); } catch { /* Setup has already been saved. */ }
      try { sessionStorage.removeItem(ONBOARDING_REQUEST_KEY); } catch { /* A new setup will make a new key. */ }
      clearReferral(); // Used once: a later business on this device is not attributed by accident.
      // The business now exists. Billing can use its real ID; do not repeat
      // onboarding just because checkout is unavailable or interrupted.
      try {
        const branch = business.branches?.find(item => item.name === branches[0]?.name.trim()) ?? business.branches?.[0];
        if (branch) {
          localStorage.setItem("selectedBranchId", branch.id);
          localStorage.setItem("selectedBranch", branch.name);
        }
      } catch { /* The subscription page validates the business independently. */ }
      router.replace("/onboarding/subscription?businessId=" + encodeURIComponent(business.id));
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Unable to save your business.";
      if (cause instanceof KassaRequestError && cause.status === 401) {
        setSessionState("expired");
        setError("");
      } else if (cause instanceof KassaRequestError && cause.status === 403 && cause.code === "EMAIL_VERIFICATION_REQUIRED") {
        setSessionState("verification");
        setError("");
      } else if (cause instanceof KassaRequestError && cause.status === 409 && cause.code === "ONBOARDING_ACCOUNT_CHANGED") {
        setSessionState("different");
        setError("");
      } else {
        setError(message);
      }
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sessionState !== "ready") return;
    if (step < 4) handleContinue();
    else void handleFinish();
  }

  return (
    <main className={styles.page}>
      <aside className={styles.sidebar}>
        <div className={styles.brand}><Image src="/logo.png" alt="" width={36} height={36} unoptimized /><span>KASSA</span></div>
        <div className={styles.sideIntro}>
          <p className={styles.eyebrow}>YOUR WORKSPACE</p>
          <h2>Build a better way<br />to run your store.</h2>
          <p>Set up your business, then choose a plan that fits.</p>
        </div>
        <ol className={styles.sideSteps} aria-label="Setup progress">
          {steps.map(({ label, icon: Icon }, index) => {
            const done = index + 1 < step;
            const active = index + 1 === step;
            return <li key={label} aria-current={active ? "step" : undefined} className={active ? styles.activeStep : done ? styles.doneStep : styles.futureStep}>
              <span className={styles.stepIcon}>{done ? <Check size={19} /> : <Icon size={20} strokeWidth={1.7} />}</span>
              <div><span className={styles.stepNumber}>Step {index + 1}</span><strong>{label}</strong></div>
              {done && <span className={styles.completedText}>Done</span>}
            </li>;
          })}
        </ol>
        <div className={styles.sideTip}><Info size={20} strokeWidth={1.7} /><div><strong>Good to know</strong><p>{current.tip}</p></div></div>
        <p className={styles.sideFooter}>Built for Nigerian businesses.</p>
      </aside>
      <section className={styles.content}>
        <header className={styles.topbar}>
          <div className={styles.mobileBrand}><Image src="/logo.png" alt="" width={32} height={32} unoptimized /><span>KASSA</span></div>
          <span className={styles.setupLabel}>Business setup</span>
          <span className={styles.progressLabel}>Step {step} of {steps.length}</span>
        </header>
        <div className={styles.progressTrack} role="progressbar" aria-label="Onboarding progress" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={step}>
          {steps.map((item, index) => <span key={item.label} className={index < step ? styles.progressFilled : ""} />)}
        </div>
        <div className={styles.mobileSteps} aria-hidden="true">{steps.map((item, index) => <span key={item.label} className={index + 1 === step ? styles.mobileCurrent : ""}>{item.short}</span>)}</div>
        <div className={styles.workspace}>
          <div className={styles.intro}>
            <div className={styles.titleIcon}><StepIcon size={25} strokeWidth={1.7} /></div>
            <h1>{current.title}</h1>
            <p>{current.description}</p>
          </div>

          <form onSubmit={handleSubmit} aria-busy={submitting} className={styles.form}>
            {sessionState !== "ready" && (
              <div className={styles.sessionNotice} role="status">
                <Info size={20} />
                <div>
                  <strong>{sessionState === "checking" ? "Checking your session…" : sessionState === "expired" ? "Your session has expired." : sessionState === "different" ? "A different account is signed in." : sessionState === "verification" ? "Verify your email to continue." : "Could not check your session."}</strong>
                  <p>{sessionState === "checking" ? "Please wait while we check your account." : sessionState === "unavailable" ? "Your details are still here. Check your connection and try again." : sessionState === "verification" ? "Complete verification in a new tab, then return here and check your session. Your entered details will remain in this tab." : "Keep this page open. Sign in to the same account in a new tab, return here and check your session. Your entered details will remain in this tab."}</p>
                  {accountEmail && (sessionState === "expired" || sessionState === "different" || sessionState === "verification") && <p className={styles.sessionEmail}>{accountEmail}</p>}
                  {sessionState !== "checking" && <div className={styles.sessionActions}>
                    {(sessionState === "expired" || sessionState === "different") && <a href="/login" target="_blank" rel="noopener noreferrer" className={styles.sessionLink}>Sign in in a new tab <ArrowRight size={15} /></a>}
                    {sessionState === "verification" && <a href="/verify-email?send=1" target="_blank" rel="noopener noreferrer" className={styles.sessionLink}>Verify email in a new tab <ArrowRight size={15} /></a>}
                    <button type="button" className={styles.back} onClick={() => void checkSession()}>Check session</button>
                  </div>}
                </div>
              </div>
            )}
            <fieldset disabled={submitting || sessionState !== "ready"} className={styles.fields}>
              {step === 1 && <>
                <Field id="businessName" label="Business name" value={businessName} onChange={event => setBusinessName(event.target.value)} placeholder="e.g. Adebola Pharmacy" maxLength={150} autoComplete="organization" required />
                <Select id="businessType" label="Business type (optional)" value={businessType} onChange={setBusinessType}>
                  <option value="">Select business type</option>
                  {businessTypes.map(type => <option key={type}>{type}</option>)}
                </Select>
                <Field id="registeredName" label="Registered business name (optional)" value={registeredName} onChange={event => setRegisteredName(event.target.value)} placeholder="As registered with CAC" maxLength={200} />
                <Field id="staffCount" label="Number of staff (optional)" type="number" min={0} max={100000} step={1} inputMode="numeric" value={staffCount} onChange={event => setStaffCount(event.target.value)} placeholder="e.g. 3" />
              </>}

              {step === 2 && <>
                {branches.map((branch, index) => <div key={index} className={styles.entry}>
                  <div className={styles.entryHeader}><span><Building2 size={18} /> {index === 0 ? "Main store" : "Branch " + (index + 1)}</span>
                    {index > 0 && <button type="button" className={styles.remove} aria-label={"Remove branch " + (index + 1)} onClick={() => setBranches(items => items.filter((_, i) => i !== index))}><X size={17} /></button>}
                  </div>
                  <Field id={"branchName-" + index} label="Branch name" value={branch.name} onChange={event => updateBranch(index, "name", event.target.value)} placeholder="e.g. Main branch" maxLength={120} required />
                  <Field id={"branchAddress-" + index} label="Address (optional)" value={branch.address} onChange={event => updateBranch(index, "address", event.target.value)} placeholder="e.g. Wuse II, Abuja" maxLength={300} />
                  <Field id={"branchPhone-" + index} label="Phone number (optional)" value={branch.phone} onChange={event => updateBranch(index, "phone", event.target.value)} placeholder="+234" type="tel" maxLength={32} />
                </div>)}
                <div className={styles.notice}><Info size={18} /><p>Start with one branch. Additional branches can be added from Staff &amp; branches after choosing a subscription with sufficient capacity.</p></div>
              </>}

              {step === 3 && <>
                <Field id="settlementBank" label="Bank or receiving institution" value={settlementBank} onChange={event => setSettlementBank(event.target.value)} placeholder="Enter your bank name" maxLength={100} />
                <Field id="accountNumber" label="Account number" value={accountNumber} inputMode="numeric" maxLength={10} onChange={event => setAccountNumber(event.target.value.replace(/\D/g, "").slice(0, 10))} placeholder="10-digit account number" />
                <Field id="accountName" label="Account holder name" value={accountName} onChange={event => setAccountName(event.target.value)} placeholder="Name on the receiving account" maxLength={150} />
                <div className={styles.notice}><Info size={18} /><p>Account details are supplied by you, not verified by a bank. Adding an account does not enable automatic payment notifications. This step is optional.</p></div>
              </>}

              {step === 4 && <>
                {staff.map((member, index) => <div key={index} className={styles.entry}>
                  <div className={styles.entryHeader}><span><Users size={18} /> Staff member {index + 1}</span>
                    <button type="button" className={styles.remove} aria-label={"Remove staff member " + (index + 1)} onClick={() => setStaff(items => items.filter((_, i) => i !== index))}><X size={17} /></button>
                  </div>
                  <div className={styles.fieldRow}>
                    <Field id={"staffName-" + index} label="Full name" value={member.fullName} onChange={event => updateStaff(index, "fullName", event.target.value)} placeholder="e.g. Ada Okafor" maxLength={120} />
                    <Select id={"staffRole-" + index} label="Role" value={member.role} onChange={value => updateStaff(index, "role", value)}>{roles.map(role => <option key={role}>{role}</option>)}</Select>
                  </div>
                  <Field id={"staffPhone-" + index} label="Phone number (optional)" value={member.phone} onChange={event => updateStaff(index, "phone", event.target.value)} placeholder="+234" type="tel" maxLength={32} />
                </div>)}
                <button type="button" className={styles.add} onClick={addStaff} disabled={staff.length >= 50}><Plus size={18} /> Add a staff member</button>
                <div className={styles.notice}><Info size={18} /><p>Staff details are saved as drafts only. Leave this step empty to invite staff later.</p></div>
              </>}
            </fieldset>
            {error && <p role="alert" className={styles.error}>{error}</p>}
            <div className={styles.actions}>
              <button type="button" className={styles.back} disabled={step === 1 || submitting} onClick={() => { setError(""); setStep(value => Math.max(1, value - 1)); window.scrollTo({ top: 0 }); }}><ArrowLeft size={17} /> Back</button>
              <button type="submit" className={styles.primary} disabled={submitting || sessionState !== "ready"}>{submitting ? "Saving business…" : step === 4 ? "Continue to plans" : "Continue"} {!submitting && <ArrowRight size={18} />}</button>
            </div>
            <p className={styles.saveNote}>{step === 4 ? "Your business will be saved before you choose a subscription." : "You can go back and edit these details before finishing."}</p>
          </form>
        </div>
      </section>
    </main>
  );
}
