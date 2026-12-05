import type { ReactNode } from "react";
import KassaAccessGate from "@/components/KassaAccessGate";

export default function ExpensesLayout({ children }: { children: ReactNode }) {
  return <KassaAccessGate permission="Owner" title="Expenses">{children}</KassaAccessGate>;
}
