import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Set up your business | KASSA",
  description: "Set up your business, branches and team in KASSA.",
};

export default function OnboardingLayout({ children }: { children: ReactNode }) {
  return children;
}
