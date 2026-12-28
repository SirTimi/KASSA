import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, LegalContact } from "@/components/legal/LegalPage";

export const metadata: Metadata = { title: "Privacy Policy | KASSA", description: "How KASSA handles personal and business data." };

export default function PrivacyPage() {
  return <LegalPage title="Privacy Policy" description="How we collect, use, protect and retain information when you use KASSA on the web and mobile.">
    <h2>1. Who we are</h2>
    <p>KASSA is a retail and business management service provided by E15 Technologies Limited, Nigeria. This policy covers kassa.com.ng, the KASSA mobile app and associated services. For questions about personal data, contact <LegalContact/>.</p>
    <p>We determine how account, service administration and security data are processed. A merchant generally determines why and how its staff, customer and business records are collected; we process those records to provide the merchant&apos;s service. Merchants must provide their own appropriate privacy notices and lawful basis for collecting customer and staff data.</p>
    <h2>2. Information we process</h2>
    <ul>
      <li>Account information: name, email, optional telephone number, login credentials (passwords are stored as hashes), session and account verification information.</li>
      <li>Business information: business name, registration name where supplied, locations, branch addresses and contact details, roles, staff information and receiving bank details including account number and account name.</li>
      <li>Merchant records: products, stock, prices, sales, payment method and status, expenses, receipt attachments, customer names and optional contact details, addresses, notes, disputes and reports. The merchant decides what records to enter.</li>
      <li>Subscription information: selected plan, amount, currency, provider reference, payment status and billing history.</li>
      <li>Support and service information: messages, attachments where supported, account identifiers, technical request and error logs, IP addresses, timestamps and device/browser information available to the service.</li>
    </ul>
    <h2>3. Camera, files and offline storage</h2>
    <p>The app requests camera permission for barcode scanning and relevant document capture where available. Barcode scanning reads the product code from the camera; it does not require sending the live camera feed to our servers. If you choose to upload a receipt or document, the selected file is sent to KASSA for storage and retrieval by authorised users. Permission can be withdrawn in device settings; affected features may stop working.</p>
    <p>To support offline selling, KASSA stores selected catalogues, sale records and local preferences on your device or browser. The mobile app uses local SQLite storage and secure storage for remembered session credentials; the website uses authentication cookies and local browser storage, including its offline database. Queued sales are submitted when you reconnect and sync. Local copies or exported files can remain after signing out or account closure. Sync and resolve offline sales before clearing browser or app data, uninstalling or deleting an account.</p>
    <h2>4. Why we use data and lawful bases</h2>
    <p>We use information to create and administer accounts, authenticate users, manage roles, record sales and stock, provide reports, process subscription payments, synchronise data, respond to support requests, prevent abuse, maintain service security and comply with legal obligations. Depending on the purpose, processing is necessary to perform our agreement, comply with law, pursue legitimate interests that do not override your rights, or based on consent where required. You can withdraw consent for processing that relies on consent.</p>
    <h2>5. Payments and recipients</h2>
    <p>KASSA records merchant payments but does not receive or settle customers&apos; funds on behalf of merchants. Customers pay merchants directly. Where enabled, our subscription payment provider (Monnify) processes KASSA software subscription payments through its hosted checkout. KASSA receives payment references and results, not the card details entered at hosted checkout. Historical payment records may reference Paystack.</p>
    <p>Data is shared as needed with authorised business owners and staff, cloud hosting/database/storage providers (Google Cloud), email delivery services, payment providers for subscription processing, and service/support personnel. We may disclose information to competent authorities where legally required. We do not use merchant records for advertising sales. Device and service providers may process technical information under their own applicable policies.</p>
    <p>If you set up a business through another business&apos;s referral link, the owner of that business can see your business name, the date you joined and whether you have paid for a KASSA plan. They cannot see your sales, customers, staff, amounts paid or any other record.</p>
    <h2>6. Security and international processing</h2>
    <p>We use HTTPS, password hashing, authenticated access, role and business-level authorisation and private document storage for relevant services. No system is completely secure. Keep your password private and restrict access to devices containing business records.</p>
    <p>The service uses Google Cloud infrastructure in Europe and may use other service providers outside Nigeria. International transfers must have an appropriate legal basis and safeguards under applicable data protection law. Contact us for information about the safeguards applicable to your data.</p>
    <h2>7. Retention and deletion</h2>
    <p>We retain account and service information while needed to provide the service. We retain business, transaction, accounting and audit records for legitimate purposes, including applicable legal requirements, fraud prevention, dispute resolution and record integrity, for as long as necessary for those purposes. Backup copies are subject to the backup retention lifecycle. Exact retention depends on record type and applicable obligations.</p>
    <p>When you permanently close your KASSA login, the original account email and name are replaced, the phone number and account recovery/verification data are cleared, credentials are disabled and active sessions are revoked. A pseudonymous account identifier and associated records may remain where needed for legal, accounting, security or record-integrity purposes. Closing your login does not automatically delete a merchant business or the records of other users. For deletion of additional personal data, contact us so the request can be assessed and unnecessary information removed subject to applicable lawful retention.</p>
    <p>Use the <Link href="/delete-account">account deletion page</Link> for self-service closure or to request deletion of your account and associated personal data without installing the app.</p>
    <h2>8. Your choices and rights</h2>
    <p>Under applicable law, including the Nigeria Data Protection Act 2023, you may request access, correction, erasure, restriction, objection or portability of eligible personal data, withdraw consent where applicable, and complain to the Nigeria Data Protection Commission (<a href="https://ndpc.gov.ng/">NDPC</a>). These rights may be subject to lawful limitations. We may verify your identity before acting on requests. If the information was collected by a merchant, we may need to coordinate with that merchant.</p>
    <h2>9. Children and updates</h2>
    <p>KASSA is intended for business use by adults and authorised business personnel, not as a service directed to children. Contact us if you believe a child has provided personal information improperly. We may revise this policy as the service or law changes and publish the updated version here.</p>
    <h2>10. Contact</h2>
    <p>E15 Technologies Limited, Novare Central, Wuse Zone 5, Abuja, Nigeria. Email <LegalContact/> or use KASSA&apos;s signed-in support feature. Do not send passwords or full payment card details in a support request.</p>
  </LegalPage>;
}
