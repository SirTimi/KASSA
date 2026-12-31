"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { adminMe, AdminAccessError, type AdminMe } from "@/lib/admin-client";

const roleNames: Record<AdminMe["role"], string> = { SUPPORT: "Support", FINANCE: "Finance", SUPER: "Super admin" };
const pages = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/businesses", label: "Businesses" },
  { href: "/admin/plans", label: "Plans & pricing" },
  { href: "/admin/admins", label: "Administrators", superOnly: true },
  { href: "/admin/log", label: "Admin log" },
  { href: "/support", label: "Support inbox" },
];

const isCurrent = (pathname: string, href: string) => href === "/admin" ? pathname === href : pathname === href || pathname.startsWith(href + "/");

// Shown to every admin page. It only decides what to draw: the API refuses
// every admin request from anyone who is not an administrator.
export default function AdminLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [me, setMe] = useState<AdminMe | null>(null);
  const [problem, setProblem] = useState<{ message: string; signedOut: boolean } | null>(null);

  useEffect(() => {
    let current = true;
    adminMe().then(result => { if (current) setMe(result); }).catch(cause => {
      if (!current) return;
      const status = cause instanceof AdminAccessError ? cause.status : 0;
      setProblem({
        signedOut: status === 401,
        message: status === 401 ? "Sign in to KASSA with your administrator account to open the admin panel."
          : status === 403 ? "This account is not a KASSA administrator."
          : cause instanceof Error ? cause.message : "The admin panel could not be loaded.",
      });
    });
    return () => { current = false; };
  }, []);

  if (problem) return <main className="flex min-h-screen items-center justify-center bg-[#F8FAF9] p-6 text-[#172923]">
    <div className="max-w-md rounded-xl border border-gray-200 bg-white p-6 text-center">
      <h1 className="text-xl font-bold">KASSA admin</h1>
      <p role="alert" className="mt-3 text-sm text-gray-700">{problem.message}</p>
      <Link className="mt-5 inline-block rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white"
        href={problem.signedOut ? "/login" : "/dashboard"}>{problem.signedOut ? "Sign in" : "Back to dashboard"}</Link>
    </div>
  </main>;
  if (!me) return <main className="flex min-h-screen items-center justify-center bg-[#F8FAF9] text-sm text-gray-600"><p role="status">Loading the admin panel…</p></main>;

  return <div className="min-h-screen bg-[#F8FAF9] text-[#172923]">
    <header className="border-b border-gray-200 bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-8">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <span className="text-lg font-bold">KASSA admin</span>
          <nav aria-label="Admin sections" className="flex flex-wrap gap-1">
            {pages.filter(page => !("superOnly" in page) || me.canManageAdmins).map(page => <Link key={page.href} href={page.href} aria-current={isCurrent(pathname, page.href) ? "page" : undefined}
              className={"rounded-lg px-3 py-1.5 text-sm font-semibold " + (isCurrent(pathname, page.href) ? "bg-emerald-800 text-white" : "text-gray-700 hover:bg-gray-100")}>{page.label}</Link>)}
          </nav>
        </div>
        <p className="text-xs text-gray-600">{me.email} · <span className="font-semibold text-emerald-800">{roleNames[me.role]}</span></p>
      </div>
    </header>
    <main className="mx-auto max-w-6xl p-4 md:p-8">{children}</main>
  </div>;
}
