import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import styles from "./recovery.module.css";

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
      <footer className={styles.footer}>Built for Nigerian businesses.</footer>
    </main>
  );
}
