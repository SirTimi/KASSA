"use client";

// Charts for the admin dashboard, drawn as plain SVG and HTML (no chart library).
// Colours: KASSA green, then orange, then blue, in that fixed order. The set was
// checked for colour-blind separation; orange is light on white, so every chart
// also carries a legend or labels and a table view, never colour alone.

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import Link from "next/link";

export const SERIES_COLORS = ["#047857", "#f47230", "#257de0"] as const;
const INK = "#172923", MUTED = "#5b6b66", GRID = "#e7ebe9", AXIS = "#c2c9c6";

export type Series = { name: string; values: number[] };

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(entries => setWidth(Math.floor(entries[0].contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** The top of the axis: the smallest clean number at or above `max` that splits into four whole steps. */
export function axisTop(max: number): number {
  for (let power = 1; ; power *= 10) {
    for (const base of [1, 2, 5]) if (base * power * 4 >= max) return base * power * 4;
  }
}
const compact = (value: number) => value >= 1_000_000 ? (value / 1_000_000).toFixed(value % 1_000_000 ? 1 : 0) + "M" : value >= 10_000 ? Math.round(value / 1000) + "K" : value.toLocaleString("en-NG");
export const shortDay = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const longDay = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function ChartCard({ title, note, legend, table, children }: {
  title: string; note?: string; legend?: { name: string; color: string; line?: boolean }[];
  table: { head: string[]; rows: (string | number)[][] }; children: ReactNode;
}) {
  return <section className="rounded-2xl border border-gray-200 bg-white p-5" aria-label={title}>
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
      <div><h2 className="text-base font-bold">{title}</h2>{note && <p className="text-xs text-gray-500">{note}</p>}</div>
      {legend && <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-700">
        {legend.map(item => <li key={item.name} className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block rounded-sm" style={{ background: item.color, width: item.line ? 14 : 10, height: item.line ? 3 : 10 }}/>{item.name}
        </li>)}
      </ul>}
    </div>
    <div className="mt-3">{children}</div>
    <details className="mt-2 text-xs text-gray-600">
      <summary className="cursor-pointer select-none font-semibold text-gray-600">View as table</summary>
      <div className="mt-2 max-h-56 overflow-auto"><table className="w-full text-left tabular-nums">
        <thead><tr>{table.head.map(cell => <th key={cell} className="border-b border-gray-200 py-1 pr-3 font-semibold">{cell}</th>)}</tr></thead>
        <tbody>{table.rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j} className="border-b border-gray-100 py-1 pr-3">{cell}</td>)}</tr>)}</tbody>
      </table></div>
    </details>
  </section>;
}

function Tooltip({ x, width, title, rows, total }: { x: number; width: number; title: string; rows: { name: string; value: string; color: string }[]; total?: string }) {
  const right = x > width / 2;
  return <div role="status" className="pointer-events-none absolute top-1 z-10 min-w-[150px] rounded-lg border border-gray-200 bg-white p-2.5 text-xs shadow-md"
    style={right ? { right: width - x + 12 } : { left: x + 12 }}>
    <p className="mb-1 text-gray-500">{title}</p>
    {rows.map(row => <p key={row.name} className="flex items-center justify-between gap-4">
      <span className="flex items-center gap-1.5 text-gray-600"><span aria-hidden className="inline-block h-[3px] w-3 rounded" style={{ background: row.color }}/>{row.name}</span>
      <span className="font-bold text-[#172923]">{row.value}</span>
    </p>)}
    {total !== undefined && <p className="mt-1 flex justify-between gap-4 border-t border-gray-100 pt-1"><span className="text-gray-600">Total</span><span className="font-bold text-[#172923]">{total}</span></p>}
  </div>;
}

function useHover(count: number) {
  const [index, setIndex] = useState<number | null>(null);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Escape") return;
    event.preventDefault();
    setIndex(now => event.key === "Escape" ? null : Math.max(0, Math.min(count - 1, (now ?? count - 1) + (event.key === "ArrowRight" ? 1 : -1))));
  };
  return { index, setIndex, onKeyDown };
}

function Axis({ top, left, plotWidth, plotHeight, offsetTop, format = compact }: { top: number; left: number; plotWidth: number; plotHeight: number; offsetTop: number; format?: (value: number) => string }) {
  return <g>{[0, 1, 2, 3, 4].map(step => {
    const y = offsetTop + plotHeight - (plotHeight * step) / 4;
    return <g key={step}>
      <line x1={left} x2={left + plotWidth} y1={y} y2={y} stroke={step === 0 ? AXIS : GRID} strokeWidth={1}/>
      <text x={left - 8} y={y + 4} textAnchor="end" fontSize={11} fill={MUTED}>{format((top * step) / 4)}</text>
    </g>;
  })}</g>;
}
const dayTicks = (count: number) => Array.from({ length: count }, (_, i) => i).filter(i => (count - 1 - i) % 7 === 0);

/** Change over time for one to three series on one axis. The pointer finds the day; the tooltip lists every series. */
export function LineChart({ days, series, label }: { days: string[]; series: Series[]; label: string }) {
  const [ref, width] = useWidth();
  const hover = useHover(days.length);
  const height = 230, left = 40, right = 44, offsetTop = 12, bottom = 26;
  const plotWidth = Math.max(0, width - left - right), plotHeight = height - offsetTop - bottom;
  const top = axisTop(Math.max(1, ...series.flatMap(item => item.values)));
  const x = (i: number) => left + (days.length > 1 ? (plotWidth * i) / (days.length - 1) : 0);
  const y = (value: number) => offsetTop + plotHeight - (plotHeight * value) / top;
  const move = (event: PointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    hover.setIndex(Math.max(0, Math.min(days.length - 1, Math.round(((event.clientX - box.left) / Math.max(1, box.width)) * (days.length - 1)))));
  };
  const last = days.length - 1;
  // End values are printed only when the line ends sit far enough apart to be told apart.
  const ends = series.map(item => y(item.values[last] ?? 0));
  const labelEnds = ends.every((value, i) => ends.every((other, j) => i === j || Math.abs(value - other) >= 14));
  return <div ref={ref} className="relative">
    {width > 0 && <svg width={width} height={height} role="img" aria-label={label} tabIndex={0} onKeyDown={hover.onKeyDown} onBlur={() => hover.setIndex(null)} className="outline-none focus-visible:ring-2 focus-visible:ring-emerald-700">
      <Axis top={top} left={left} plotWidth={plotWidth} plotHeight={plotHeight} offsetTop={offsetTop}/>
      {dayTicks(days.length).map(i => <text key={i} x={x(i)} y={height - 6} textAnchor="middle" fontSize={11} fill={MUTED}>{shortDay(days[i])}</text>)}
      {hover.index !== null && <line x1={x(hover.index)} x2={x(hover.index)} y1={offsetTop} y2={offsetTop + plotHeight} stroke={AXIS} strokeWidth={1}/>}
      {series.map((item, s) => <g key={item.name}>
        <polyline fill="none" stroke={SERIES_COLORS[s]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" points={item.values.map((value, i) => x(i) + "," + y(value)).join(" ")}/>
        <circle cx={x(hover.index ?? last)} cy={y(item.values[hover.index ?? last] ?? 0)} r={4} fill={SERIES_COLORS[s]} stroke="#ffffff" strokeWidth={2}/>
        {labelEnds && hover.index === null && <text x={x(last) + 10} y={ends[s] + 4} fontSize={12} fontWeight={700} fill={INK}>{compact(item.values[last] ?? 0)}</text>}
      </g>)}
      <rect x={left} y={offsetTop} width={plotWidth} height={plotHeight} fill="transparent" onPointerMove={move} onPointerLeave={() => hover.setIndex(null)}/>
    </svg>}
    {hover.index !== null && <Tooltip x={x(hover.index)} width={width} title={longDay(days[hover.index])}
      rows={series.map((item, s) => ({ name: item.name, value: (item.values[hover.index!] ?? 0).toLocaleString("en-NG"), color: SERIES_COLORS[s] }))}/>}
  </div>;
}

/** Counts per day split into up to three parts, stacked. Each column is its own hover target. */
export function StackedColumns({ days, series, label }: { days: string[]; series: Series[]; label: string }) {
  const [ref, width] = useWidth();
  const hover = useHover(days.length);
  const height = 230, left = 40, right = 8, offsetTop = 12, bottom = 26;
  const plotWidth = Math.max(0, width - left - right), plotHeight = height - offsetTop - bottom;
  const totals = days.map((_, i) => series.reduce((sum, item) => sum + (item.values[i] ?? 0), 0));
  const top = axisTop(Math.max(1, ...totals));
  const band = days.length ? plotWidth / days.length : 0;
  const bar = Math.max(2, Math.min(24, band - 2));
  const baseline = offsetTop + plotHeight;
  return <div ref={ref} className="relative">
    {width > 0 && <svg width={width} height={height} role="img" aria-label={label} tabIndex={0} onKeyDown={hover.onKeyDown} onBlur={() => hover.setIndex(null)} className="outline-none focus-visible:ring-2 focus-visible:ring-emerald-700">
      <Axis top={top} left={left} plotWidth={plotWidth} plotHeight={plotHeight} offsetTop={offsetTop}/>
      {dayTicks(days.length).map(i => <text key={i} x={left + band * (i + 0.5)} y={height - 6} textAnchor="middle" fontSize={11} fill={MUTED}>{shortDay(days[i])}</text>)}
      {days.map((day, i) => {
        const cx = left + band * i + (band - bar) / 2;
        let below = 0;
        const topMost = series.reduce((found, item, s) => (item.values[i] ?? 0) > 0 ? s : found, -1);
        return <g key={day} opacity={hover.index === null || hover.index === i ? 1 : 0.45}>
          {series.map((item, s) => {
            const value = item.values[i] ?? 0;
            if (value <= 0) return null;
            const yTop = baseline - (plotHeight * (below + value)) / top, yBottom = baseline - (plotHeight * below) / top;
            below += value;
            // A 2px gap in the card colour separates the parts; only the top part has a rounded end.
            const h = Math.max(1, yBottom - yTop - (s === topMost ? 0 : 2)), yy = yBottom - h, r = s === topMost ? Math.min(4, bar / 2, h) : 0;
            return <path key={item.name} fill={SERIES_COLORS[s]} d={`M${cx},${yy + h} V${yy + r} Q${cx},${yy} ${cx + r},${yy} H${cx + bar - r} Q${cx + bar},${yy} ${cx + bar},${yy + r} V${yy + h} Z`}/>;
          })}
          <rect x={left + band * i} y={offsetTop} width={band} height={plotHeight} fill="transparent" onPointerMove={() => hover.setIndex(i)} onPointerLeave={() => hover.setIndex(null)}/>
        </g>;
      })}
    </svg>}
    {hover.index !== null && <Tooltip x={left + band * (hover.index + 0.5)} width={width} title={longDay(days[hover.index])} total={totals[hover.index].toLocaleString("en-NG")}
      rows={series.map((item, s) => ({ name: item.name, value: (item.values[hover.index!] ?? 0).toLocaleString("en-NG"), color: SERIES_COLORS[s] }))}/>}
  </div>;
}

/** A few amounts side by side (one series, one colour), each with its value on top. */
export function Columns({ items, label, format, axisFormat }: { items: { label: string; value: number }[]; label: string; format: (value: number) => string; axisFormat: (value: number) => string }) {
  const [ref, width] = useWidth();
  const hover = useHover(items.length);
  const height = 230, left = 48, right = 8, offsetTop = 22, bottom = 26;
  const plotWidth = Math.max(0, width - left - right), plotHeight = height - offsetTop - bottom;
  const top = axisTop(Math.max(1, ...items.map(item => item.value)));
  const band = items.length ? plotWidth / items.length : 0, bar = Math.max(2, Math.min(24, band - 2)), baseline = offsetTop + plotHeight;
  return <div ref={ref} className="relative">
    {width > 0 && <svg width={width} height={height} role="img" aria-label={label} tabIndex={0} onKeyDown={hover.onKeyDown} onBlur={() => hover.setIndex(null)} className="outline-none focus-visible:ring-2 focus-visible:ring-emerald-700">
      <Axis top={top} left={left} plotWidth={plotWidth} plotHeight={plotHeight} offsetTop={offsetTop} format={axisFormat}/>
      {items.map((item, i) => {
        const cx = left + band * i + (band - bar) / 2, h = (plotHeight * item.value) / top, yy = baseline - h, r = Math.min(4, bar / 2, h);
        return <g key={item.label} opacity={hover.index === null || hover.index === i ? 1 : 0.45}>
          {item.value > 0 && <path fill={SERIES_COLORS[0]} d={`M${cx},${baseline} V${yy + r} Q${cx},${yy} ${cx + r},${yy} H${cx + bar - r} Q${cx + bar},${yy} ${cx + bar},${yy + r} V${baseline} Z`}/>}
          <text x={cx + bar / 2} y={yy - 6} textAnchor="middle" fontSize={11} fontWeight={700} fill={INK}>{axisFormat(item.value)}</text>
          <text x={cx + bar / 2} y={height - 6} textAnchor="middle" fontSize={11} fill={MUTED}>{item.label}</text>
          <rect x={left + band * i} y={offsetTop} width={band} height={plotHeight} fill="transparent" onPointerMove={() => hover.setIndex(i)} onPointerLeave={() => hover.setIndex(null)}/>
        </g>;
      })}
    </svg>}
    {hover.index !== null && <Tooltip x={left + band * (hover.index + 0.5)} width={width} title={items[hover.index].label}
      rows={[{ name: label, value: format(items[hover.index].value), color: SERIES_COLORS[0] }]}/>}
  </div>;
}

/** One bar per named row on a shared baseline, each with its figure at the tip. */
export function BarList({ rows, unit }: { rows: { name: string; value: number }[]; unit: (value: number) => string }) {
  const max = Math.max(1, ...rows.map(row => row.value));
  return <ul className="space-y-3">
    {rows.map(row => <li key={row.name} className="grid grid-cols-[88px_1fr] items-center gap-3 text-sm" title={row.name + ": " + unit(row.value)}>
      <span className="truncate text-gray-700">{row.name}</span>
      <span className="flex items-center gap-2">
        <span aria-hidden className="h-3 rounded-r" style={{ width: `calc(${(row.value / max) * 100}% - 56px)`, minWidth: row.value > 0 ? 3 : 0, background: SERIES_COLORS[0] }}/>
        <span className="whitespace-nowrap font-bold tabular-nums text-[#172923]">{row.value.toLocaleString("en-NG")}</span>
      </span>
    </li>)}
  </ul>;
}

export function StatTile({ label, value, note, href }: { label: string; value: string; note?: string; href?: string }) {
  const body = <>
    <p className="text-xs font-semibold text-gray-600">{label}</p>
    <p className="mt-1 text-2xl font-semibold text-[#172923]">{value}</p>
    {note && <p className="mt-0.5 text-xs text-gray-500">{note}</p>}
  </>;
  const className = "block rounded-2xl border border-gray-200 bg-white p-4";
  return href ? <Link href={href} className={className + " hover:border-emerald-700"}>{body}</Link> : <div className={className}>{body}</div>;
}
