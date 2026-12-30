import type { Metadata } from "next";
import LandingPage from "@/components/landing/LandingPage";
import { loadPublicPricing } from "@/lib/public-plans";

export const metadata: Metadata = {
  title: "KASSA — Retail management for Nigerian businesses",
  description: "Manage sales, inventory, expenses and your team in one place. Business management software built for Nigerian retailers.",
};

// Rendered per visit so the prices shown are the ones currently set in the admin panel.
export const dynamic = "force-dynamic";

export default async function Home() {
  return <LandingPage pricing={await loadPublicPricing()} />;
}
