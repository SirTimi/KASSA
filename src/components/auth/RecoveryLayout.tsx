import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import styles from "./recovery.module.css";
import { SUPPORT_EMAIL, SUPPORT_EMAIL_LINK, SUPPORT_PHONE, SUPPORT_PHONE_LINK } from "@/lib/support-contact";

export default function RecoveryLayout({ children }: { children: ReactNode }) {
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link href="/" className={styles.brand} aria-label="KASSA home">
          <Image src="/logo.png" width={34} height={34} alt="" unoptimized />
          <span>KASSA</span>
        </Link>
        <Link href="/login" className={styles.back}><ArrowLeft size={16} /> Back to login</Link>
      </header>
      <div className={styles.center}>
        <section className={styles.card}>{children}</section>
      </div>
      <footer className={styles.footer}>Built for Nigerian businesses.<br />Support: <a href={SUPPORT_PHONE_LINK} style={{ color: "inherit", textDecoration: "underline" }}>{SUPPORT_PHONE}</a> · <a href={SUPPORT_EMAIL_LINK} style={{ color: "inherit", textDecoration: "underline" }}>{SUPPORT_EMAIL}</a></footer>
    </main>
  );
}
