import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, LegalContact } from "@/components/legal/LegalPage";
import styles from "@/components/legal/legal.module.css";
import AccountDeletionForm from "./AccountDeletionForm";

export const metadata: Metadata = { title: "Delete your KASSA account", description: "Request permanent deletion of your KASSA account and associated personal data." };

export default function DeleteAccountPage() {
  return <LegalPage title="Delete your KASSA account" description="Request deletion of your login and associated personal data, even if you no longer have the mobile app.">
    <h2>Request account and data deletion</h2>
    <p>Use the button below to email your request to the KASSA team at E15 Technologies Limited. Include the email address registered to KASSA and state that you want your account and associated personal data deleted. If you cannot access the account, explain that in your request. Do not include your password or card details. We may verify your identity and clarify any necessary business record retention before acting.</p>
    <a className={styles.primary} href="mailto:info@e15technologies.com?subject=KASSA%20account%20and%20data%20deletion%20request&body=Registered%20KASSA%20email%3A%20%0A%0AI%20request%20permanent%20deletion%20of%20my%20KASSA%20account%20and%20associated%20personal%20data.%0A%0A">Email deletion request</a>
    <p>You can also send the request directly to <LegalContact subject="KASSA account and data deletion request"/>. Sending an email starts a request; it does not itself close the account.</p>
    <h2>Before permanently closing your login</h2>
    <ul><li>Sync or resolve offline sales on every phone and browser. Closing a login can prevent later synchronisation.</li><li>Resolve pending transactions and subscription payments. Paid terms are manually renewed, not automatically charged.</li><li>If you own a business, arrange continuing access and export records required for accounting or other obligations before closing your login.</li></ul>
    <h2>Close your login online</h2>
    <p>Any ordinary KASSA account holder can use the signed-in form below. You do not need owner permissions or the mobile app. In the mobile app, find this page under Profile → Legal &amp; Privacy → Delete my account. Owners may also use the account closure section in Business settings.</p>
    <AccountDeletionForm/>
    <h2>What is deleted and what is retained?</h2>
    <p>Self-service closure permanently disables login, revokes sessions, replaces the original account name and email, and clears the phone and recovery/verification information. It is not reversible. The associated account identifier, business records, financial transactions, disputes, support and audit records may be retained where necessary for accounting, legal obligations, security, fraud prevention or record integrity. Backups expire according to their applicable retention lifecycle. Local offline copies and exported files may remain on your devices.</p>
    <p>To request deletion of any remaining personal information, use the email request above. We assess associated records and remove information no longer necessary, subject to legal and other legitimate retention needs. Closing a login does not delete other users&apos; data or an entire merchant business. See our <Link href="/privacy">Privacy Policy</Link> for details.</p>
  </LegalPage>;
}
