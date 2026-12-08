import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Log in | KASSA",
  description: "Log in to manage your sales, inventory and business with KASSA.",
};

export default function LoginLayout({ children }: { children: ReactNode }) {
  return children;
}
