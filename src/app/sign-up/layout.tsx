import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Create your KASSA account",
  description: "Create an account and set up your retail business with KASSA.",
};

export default function SignUpLayout({ children }: { children: ReactNode }) {
  return children;
}
