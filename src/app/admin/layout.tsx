"use client";

import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CreditCard, LayoutDashboard, Lock, Menu, MessagesSquare, PanelLeftClose, PanelLeftOpen, ScrollText, ShieldCheck, Store, Tags, Users, X, type LucideIcon,
} from "lucide-react";
import { adminMe, AdminAccessError, ADMIN_ROLE_NAMES, lockAdminPanel, type AdminMe } from "@/lib/admin-client";
import { TwoStepPrompt, TwoStepSetup } from "@/components/admin/TwoStepGate";

type Page = { href: string; label: string; icon: LucideIcon; superOnly?: boolean };
const pages: Page[] = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard },
  { href: "/admin/businesses", label: "Businesses", icon: Store },
  { href: "/admin/users", label: "Accounts", icon: Users },
  { href: "/admin/payments", label: "Payments", icon: CreditCard },
  { href: "/admin/plans", label: "Plans & pricing", icon: Tags },
  { href: "/admin/admins", label: "Administrators", icon: ShieldCheck, superOnly: true },
  { href: "/admin/log", label: "Admin log", icon: ScrollText },
  { href: "/support", label: "Support inbox", icon: MessagesSquare },
];
const isCurrent = (pathname: string, href: string) => href === "/admin" ? pathname === href : pathname === href || pathname.startsWith(href + "/");
const COLLAPSED_KEY = "kassa-admin-sidebar-collapsed";
// Whether the sidebar is narrowed, remembered per browser. Storage can be
// unavailable (private windows); then it simply starts open and is not remembered.
const COLLAPSED_EVENT = "kassa-admin-sidebar";
let unsaved = false;   // used only when storage is unavailable
const readCollapsed = () => { try { return window.localStorage.getItem(COLLAPSED_KEY) === "1"; } catch { return unsaved; } };
const watchCollapsed = (notify: () => void) => {
  window.addEventListener(COLLAPSED_EVENT, notify); window.addEventListener("storage", notify);
  return () => { window.removeEventListener(COLLAPSED_EVENT, notify); window.removeEventListener("storage", notify); };
};

// The frame around every admin page. It only decides what to draw: the API
// refuses every admin request from anyone who is not an administrator with a
// two-step code entered in this browser.
export default function AdminLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [me, setMe] = useState<AdminMe | null>(null);
  const [problem, setProblem] = useState<{ message: string; signedOut: boolean } | null>(null);
  const collapsed = useSyncExternalStore(watchCollapsed, readCollapsed, () => false);   // wide screens: icons only
  const [drawerOpen, setDrawerOpen] = useState(false); // phones: slide-over menu

  const load = useCallback(() => adminMe().then(result => { setMe(result); setProblem(null); }).catch(cause => {
    const status = cause instanceof AdminAccessError ? cause.status : 0;
    setProblem({
      signedOut: status === 401,
      message: status === 401 ? "Sign in to KASSA with your administrator account to open the admin panel."
        : status === 403 ? "This account is not a KASSA administrator."
        : cause instanceof Error ? cause.message : "The admin panel could not be loaded.",
    });
  }), []);
  useEffect(() => { void load(); }, [load]);
  const toggleCollapsed = () => { unsaved = !collapsed; try { window.localStorage.setItem(COLLAPSED_KEY, collapsed ? "0" : "1"); } catch { /* not remembered */ } window.dispatchEvent(new Event(COLLAPSED_EVENT)); };
  const lock = () => { void lockAdminPanel().catch(() => null).then(load); };

  if (problem) return <main className="flex min-h-screen items-center justify-center bg-[#F4F7F5] p-6 text-[#172923]">
    <div className="max-w-md rounded-2xl border border-gray-200 bg-white p-6 text-center">
      <h1 className="text-xl font-bold">KASSA admin</h1>
      <p role="alert" className="mt-3 text-sm text-gray-700">{problem.message}</p>
      <Link className="mt-5 inline-block rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white"
        href={problem.signedOut ? "/login" : "/dashboard"}>{problem.signedOut ? "Sign in" : "Back to dashboard"}</Link>
    </div>
  </main>;
  // The second lock: nothing of the panel is drawn, and the API serves nothing, until a code has been entered in this browser.
  if (me && !me.twoStep.enrolled) return <TwoStepSetup email={me.email} onDone={() => void load()}/>;
  if (me && !me.twoStep.verified) return <TwoStepPrompt email={me.email} onDone={() => void load()}/>;
  if (!me) return <main className="flex min-h-screen items-center justify-center bg-[#F4F7F5] text-sm text-gray-600"><p role="status">Loading the admin panel…</p></main>;

  const visible = pages.filter(page => !page.superOnly || me.canManageAdmins);
  const current = visible.find(page => isCurrent(pathname, page.href));
  const menu = (compact: boolean) => <>
    <nav aria-label="Admin sections" className="flex-1 space-y-1 overflow-y-auto px-3 py-3">
      {visible.map(page => {
        const active = isCurrent(pathname, page.href);
        return <Link key={page.href} href={page.href} onClick={() => setDrawerOpen(false)} aria-current={active ? "page" : undefined} title={compact ? page.label : undefined} aria-label={page.label}
          className={"flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors " + (compact ? "justify-center " : "") +
            (active ? "bg-emerald-600 text-white" : "text-emerald-50/80 hover:bg-white/10 hover:text-white")}>
          <page.icon size={18} aria-hidden className="shrink-0"/>{!compact && <span className="truncate">{page.label}</span>}
        </Link>;
      })}
    </nav>
    <div className="border-t border-white/10 p-3">
      {!compact && <div className="mb-2 px-1">
        <p className="truncate text-xs text-emerald-50/70" title={me.email}>{me.email}</p>
        <p className="text-xs font-semibold text-emerald-300">{ADMIN_ROLE_NAMES[me.role]}</p>
      </div>}
      <button type="button" onClick={lock} title="Lock panel" aria-label="Lock panel"
        className={"flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-semibold text-emerald-50/80 hover:bg-white/10 hover:text-white " + (compact ? "justify-center" : "")}>
        <Lock size={18} aria-hidden className="shrink-0"/>{!compact && "Lock panel"}
      </button>
    </div>
  </>;

  return <div className="min-h-screen bg-[#F4F7F5] text-[#172923]">
    {/* Wide screens: a sidebar that narrows to icons */}
    <aside data-testid="sidebar" data-collapsed={collapsed ? "yes" : "no"}
      className={"fixed inset-y-0 left-0 z-30 hidden flex-col bg-[#0E2F26] transition-[width] duration-200 md:flex " + (collapsed ? "w-[72px]" : "w-60")}>
      <div className={"flex h-16 items-center border-b border-white/10 px-4 " + (collapsed ? "justify-center" : "justify-between")}>
        {!collapsed && <span className="text-lg font-bold text-white">KASSA <span className="font-semibold text-emerald-300">admin</span></span>}
        <button type="button" onClick={toggleCollapsed} aria-label={collapsed ? "Expand the menu" : "Collapse the menu"} aria-expanded={!collapsed}
          className="rounded-lg p-2 text-emerald-50/80 hover:bg-white/10 hover:text-white">
          {collapsed ? <PanelLeftOpen size={18} aria-hidden/> : <PanelLeftClose size={18} aria-hidden/>}
        </button>
      </div>
      {menu(collapsed)}
    </aside>

    {/* Phones: a top bar and a slide-over menu */}
    <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-gray-200 bg-white px-4 md:hidden">
      <button type="button" onClick={() => setDrawerOpen(true)} aria-label="Open the menu" className="rounded-lg p-2 text-gray-700 hover:bg-gray-100"><Menu size={20} aria-hidden/></button>
      <span className="text-sm font-bold">{current?.label ?? "KASSA admin"}</span>
      <span className="w-9" aria-hidden/>
    </header>
    {drawerOpen && <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="Menu">
      <button type="button" aria-label="Close the menu" className="absolute inset-0 bg-black/40" onClick={() => setDrawerOpen(false)}/>
      <div className="absolute inset-y-0 left-0 flex w-64 flex-col bg-[#0E2F26]">
        <div className="flex h-14 items-center justify-between border-b border-white/10 px-4">
          <span className="text-lg font-bold text-white">KASSA <span className="font-semibold text-emerald-300">admin</span></span>
          <button type="button" onClick={() => setDrawerOpen(false)} aria-label="Close the menu" className="rounded-lg p-2 text-emerald-50/80 hover:bg-white/10"><X size={18} aria-hidden/></button>
        </div>
        {menu(false)}
      </div>
    </div>}

    <div className={"transition-[padding] duration-200 " + (collapsed ? "md:pl-[72px]" : "md:pl-60")}>
      <main className="mx-auto max-w-6xl p-4 md:p-8">{children}</main>
    </div>
  </div>;
}
