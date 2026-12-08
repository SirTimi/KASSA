import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Forgot password | KASSA", robots: { index: false, follow: false } };

export default function PasswordLayout({ children }: { children: ReactNode }) {
  return children;
}
