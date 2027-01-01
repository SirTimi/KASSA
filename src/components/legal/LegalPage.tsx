import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import styles from "./legal.module.css";
import { SUPPORT_EMAIL, SUPPORT_EMAIL_LINK, SUPPORT_PHONE, SUPPORT_PHONE_LINK } from "@/lib/support-contact";

export function LegalPage({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return <div className={styles.page}>
    <header className={styles.header}>
      <Link href="/" className={styles.brand}><Image src="/logo.png" alt="" width={34} height={34} unoptimized/> KASSA</Link>
      <Link href="/" className={styles.home}>Back to home</Link>
    </header>
    <main className={styles.main}>
      <div className={styles.intro}>
        <p className={styles.eyebrow}>KASSA · LEGAL & PRIVACY</p>
        <h1>{title}</h1>
        <p>{description}</p>
        <p className={styles.date}>Last updated: 11 December 2026</p>
      </div>
      <nav className={styles.nav} aria-label="Legal pages">
        <Link href="/privacy">Privacy Policy</Link><Link href="/terms">Terms of Use</Link><Link href="/delete-account">Account deletion</Link>
      </nav>
      <article className={styles.article}>{children}</article>
    </main>
    <footer className={styles.footer}>KASSA · E15 Technologies Limited <Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/delete-account">Delete account</Link><a href={SUPPORT_PHONE_LINK}>{SUPPORT_PHONE}</a><a href={SUPPORT_EMAIL_LINK}>{SUPPORT_EMAIL}</a></footer>
  </div>;
}

export function LegalContact({ subject = "KASSA privacy enquiry" }: { subject?: string }) {
  return <a href={"mailto:info@e15technologies.com?subject=" + encodeURIComponent(subject)}>info@e15technologies.com</a>;
}
