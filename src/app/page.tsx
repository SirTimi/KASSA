import type { Metadata } from "next";
import LandingPage from "@/components/landing/LandingPage";

export const metadata: Metadata = {
  title: "KASSA — Retail management for Nigerian businesses",
  description: "Manage sales, inventory, expenses and your team in one place. Business management software built for Nigerian retailers.",
};

export default function Home() {
  return <LandingPage />;
}
