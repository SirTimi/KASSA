import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, LegalContact } from "@/components/legal/LegalPage";

export const metadata: Metadata = { title: "Terms of Use | KASSA", description: "Terms for using KASSA business management software." };

export default function TermsPage() {
  return <LegalPage title="Terms of Use" description="The terms governing use of KASSA's web and mobile business management service.">
    <h2>1. Agreement and eligibility</h2>
    <p>These terms govern your use of KASSA, a service provided by E15 Technologies Limited. By creating an account or using the service, you agree to these terms. You must be legally able to enter into this agreement and, when acting for a business, have authority to do so. Our <Link href="/privacy">Privacy Policy</Link> describes our handling of personal information.</p>
    <h2>2. Service and account responsibility</h2>
    <p>KASSA provides tools for retail sales, inventory, expenses, customer records, staff, branches, reports and related business operations. You are responsible for accurate records, keeping credentials secure, giving staff appropriate permissions and notifying us of unauthorised access. Do not share an individual login. Features and availability may vary by plan, device, permission and rollout status.</p>
    <h2>3. Lawful and acceptable use</h2>
    <p>Use KASSA only for lawful business purposes. You must not submit fraudulent records, access another business without permission, misuse personal data, introduce harmful code, attempt to bypass access controls or disrupt the service. You remain responsible for your products, prices, consumer obligations, tax reporting, business licences and any sector-specific legal requirements.</p>
    <h2>4. Merchant payments</h2>
    <p>KASSA is business management software, not a bank, payment custodian or merchant settlement service. Customers pay the merchant directly through its chosen methods. Staff must confirm funds actually received before recording a payment as paid. KASSA does not guarantee the authenticity or final settlement of merchant transfers or terminal receipts. Merchants handle their customer refunds, returns, disputes and reconciliations.</p>
    <h2>5. Software subscriptions</h2>
    <p>Available plans, prices, included features and limits are presented before purchase. Plans are priced in Nigerian naira, with the displayed term and applicable limits. Renewal is manual; subscriptions do not automatically charge at the end of a term under the current billing arrangement. A paid period is activated only after confirmed payment; where applicable, new paid periods begin after the current paid period. If a paid period expires, paid features and new capacity may be restricted. Existing business records are not automatically erased on expiry.</p>
    <p>Payment providers apply their own transaction terms. Contact support about duplicate, failed or incorrect subscription charges, or refund requests. Refunds are assessed under applicable law and the circumstances of the payment. These terms do not exclude statutory refund or consumer rights. Do not repeat an ambiguous payment until the original reference has been resolved.</p>
    <h2>6. Offline selling and data accuracy</h2>
    <p>Offline features rely on previously saved catalogues and can have limited or outdated information. You must sync and reconcile queued transactions and resolve conflicts before clearing device data, switching accounts or deleting your login. Maintain appropriate business records and independent backups or exports. Reports and profit estimates depend on the information entered and are not professional accounting, tax or financial advice.</p>
    <h2>7. Business data and privacy</h2>
    <p>As between you and KASSA, you retain rights in the business content you supply. You grant KASSA the permission needed to host, process, synchronise, display and maintain that content to operate the service and meet legal obligations. You must have authority to provide customer and staff information and comply with applicable data protection law. See our Privacy Policy for information about retention, disclosures and your rights.</p>
    <h2>8. Intellectual property</h2>
    <p>KASSA and its licensors retain rights in the service, software and branding. Subject to these terms, we permit authorised users to use the service for their own legitimate business operations. You may not redistribute or resell the software itself without permission or remove proprietary notices.</p>
    <h2>9. Availability, changes and termination</h2>
    <p>We work to maintain the service but interruptions, maintenance and third-party failures may occur. We may update features and these terms, providing notice of material changes where required. We may restrict or suspend access when necessary for security, unlawful activity or serious breach, subject to applicable law. You may stop using KASSA or request permanent account closure at <Link href="/delete-account">the account deletion page</Link>. Transfer necessary business access, export required records and resolve pending sales or payments before closure.</p>
    <h2>10. Liability and governing law</h2>
    <p>To the extent permitted by law, KASSA is not responsible for losses caused by incorrect data entered by users, unauthorised actions by a user&apos;s staff, or merchant payments that were never received. Nothing in these terms excludes liability or rights that cannot lawfully be excluded. These terms are governed by the laws of Nigeria. We encourage users to contact us first to resolve concerns, without limiting any right to seek a remedy from a competent court or regulator.</p>
    <h2>11. Contact</h2>
    <p>For service or contractual questions, contact E15 Technologies Limited at <LegalContact subject="KASSA terms or subscription enquiry"/> or through signed-in support.</p>
  </LegalPage>;
}
