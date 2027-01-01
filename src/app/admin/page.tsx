"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { adminLog, adminStats, naira, type AdminLogEntry, type AdminStats } from "@/lib/admin-client";
import { BarList, ChartCard, Columns, LineChart, SERIES_COLORS, shortDay, StackedColumns, StatTile } from "@/components/admin/charts";

const monthName = (month: string) => new Date(month + "-01T00:00:00Z").toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
const monthLong = (month: string) => new Date(month + "-01T00:00:00Z").toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const nairaShort = (naira: number) => "₦" + (naira >= 1_000_000 ? (naira / 1_000_000).toFixed(naira % 1_000_000 ? 1 : 0) + "M" : naira >= 10_000 ? Math.round(naira / 1000) + "K" : naira.toLocaleString("en-NG"));
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

export default function AdminOverview() {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [log, setLog] = useState<AdminLogEntry[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    Promise.all([adminStats(), adminLog()]).then(([figures, entries]) => { if (current) { setStats(figures); setLog(entries); } })
      .catch(cause => { if (current) setError(cause instanceof Error ? cause.message : "Could not load the overview."); });
    return () => { current = false; };
  }, []);

  const count = (value: number) => value.toLocaleString("en-NG");
  return <>
    <h1 className="text-2xl font-bold">Overview</h1>
    <p className="mt-1 text-sm text-gray-600">KASSA&apos;s own figures: sign-ups, plans and subscription payments. No business&apos;s sales, stock or customers are shown anywhere in this panel.</p>
    {error && <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}
    {!stats ? !error && <p role="status" className="mt-6 text-sm text-gray-500">Loading…</p> : <>
      <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" data-testid="tiles">
        <StatTile label="Businesses" value={count(stats.totals.businesses)} href="/admin/businesses"/>
        <StatTile label="Accounts" value={count(stats.totals.accounts)} href="/admin/users"/>
        <StatTile label="On a paid plan" value={count(stats.totals.payingBusinesses)} note={stats.totals.businesses ? Math.round((stats.totals.payingBusinesses / stats.totals.businesses) * 100) + "% of businesses" : undefined}/>
        <StatTile label="Payments awaiting" value={count(stats.totals.paymentsAwaiting)} note="Invoices not yet paid" href="/admin/payments?status=PENDING"/>
        <StatTile label="Suspended accounts" value={count(stats.totals.suspendedAccounts)} href="/admin/users?suspended=1"/>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <ChartCard title="New sign-ups" note={"Last 30 days · " + count(sum(stats.signups.accounts)) + " accounts, " + count(sum(stats.signups.businesses)) + " businesses"}
            legend={[{ name: "Accounts", color: SERIES_COLORS[0], line: true }, { name: "Businesses", color: SERIES_COLORS[1], line: true }]}
            table={{ head: ["Day", "Accounts", "Businesses"], rows: stats.days.map((day, i) => [shortDay(day), stats.signups.accounts[i], stats.signups.businesses[i]]).reverse() }}>
            <LineChart label="New accounts and businesses per day" days={stats.days} series={[{ name: "Accounts", values: stats.signups.accounts }, { name: "Businesses", values: stats.signups.businesses }]}/>
          </ChartCard>
        </div>
        <ChartCard title="Businesses on each plan" note="Right now"
          table={{ head: ["Plan", "Businesses"], rows: stats.plans.map(plan => [plan.name, plan.businesses]) }}>
          <BarList rows={stats.plans.map(plan => ({ name: plan.name, value: plan.businesses }))} unit={value => value + (value === 1 ? " business" : " businesses")}/>
        </ChartCard>
      </div>

      <div className={"mt-4 grid gap-4 " + (stats.income ? "lg:grid-cols-3" : "")}>
        <div className={stats.income ? "lg:col-span-2" : ""}>
          <ChartCard title="Subscription payments" note="Invoices created per day, last 30 days, by where they stand now"
            legend={[{ name: "Paid", color: SERIES_COLORS[0] }, { name: "Awaiting payment", color: SERIES_COLORS[1] }, { name: "Failed or replaced", color: SERIES_COLORS[2] }]}
            table={{ head: ["Day", "Paid", "Awaiting payment", "Failed or replaced"], rows: stats.days.map((day, i) => [shortDay(day), stats.payments.paid[i], stats.payments.awaiting[i], stats.payments.notCompleted[i]]).reverse() }}>
            <StackedColumns label="Subscription invoices per day by status" days={stats.days}
              series={[{ name: "Paid", values: stats.payments.paid }, { name: "Awaiting payment", values: stats.payments.awaiting }, { name: "Failed or replaced", values: stats.payments.notCompleted }]}/>
          </ChartCard>
        </div>
        {stats.income && <ChartCard title="KASSA subscription income" note="Paid to KASSA for plans, by month. Finance and Super admin only."
          table={{ head: ["Month", "Income"], rows: stats.income.map(item => [monthLong(item.month), naira(item.kobo)]) }}>
          <Columns label="Income" items={stats.income.map(item => ({ label: monthName(item.month), value: item.kobo / 100 }))} format={value => naira(value * 100)} axisFormat={nairaShort}/>
        </ChartCard>}
      </div>

      <section className="mt-4 rounded-2xl border border-gray-200 bg-white p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-bold">Latest admin actions</h2>
          <Link href="/admin/log" className="text-sm font-semibold text-emerald-800">Open the admin log</Link>
        </div>
        {!log ? <p className="mt-3 text-sm text-gray-500">Loading…</p> : !log.length ? <p className="mt-3 text-sm text-gray-500">Nothing has been recorded yet.</p> :
          <ul className="mt-3 divide-y divide-gray-100 text-sm">
            {log.slice(0, 5).map(entry => <li key={entry.id} className="py-2">
              <p className="break-words">{entry.summary}</p>
              <p className="text-xs text-gray-500">{entry.adminEmail} · {new Date(entry.createdAt).toLocaleString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</p>
            </li>)}
          </ul>}
      </section>
    </>}
  </>;
}
