"use client";

import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipProps } from "recharts";

/** Chart tokens: one brand hue for single-series magnitude; text stays in stone inks. */
export const VIZ = {
  series: "#147f70",
  grid: "#e7e5e4",
  axis: "#78716c",
  // Sentiment is polarity: two poles from the validated categorical set plus a neutral gray midpoint.
  positive: "#257de0",
  neutral: "#a8a29e",
  negative: "#f47230",
};

const axisProps = { stroke: VIZ.axis, fontSize: 12, tickLine: false, axisLine: false } as const;

function ChartTooltip({ active, payload, label, unit, labelFormat }: TooltipProps<number, string> & { unit: string; labelFormat?: (l: string) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-stone-200 bg-white px-3 py-2 text-xs shadow-md">
      <p className="text-stone-500">{labelFormat ? labelFormat(String(label)) : label}</p>
      <p className="mt-0.5 font-medium text-stone-900">
        {payload[0]!.value} {unit}
      </p>
    </div>
  );
}

const shortDay = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** Calls per day: one series, so no legend. Bars rounded at the data end only. */
export function CallsPerDayChart({ data }: { data: { day: string; calls: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -16 }} barCategoryGap={2}>
        <CartesianGrid vertical={false} stroke={VIZ.grid} />
        <XAxis dataKey="day" {...axisProps} tickFormatter={shortDay} minTickGap={24} />
        <YAxis {...axisProps} allowDecimals={false} />
        <Tooltip cursor={{ fill: "#f5f5f4" }} content={<ChartTooltip unit="calls" labelFormat={shortDay} />} />
        <Bar dataKey="calls" fill={VIZ.series} radius={[4, 4, 0, 0]} maxBarSize={28} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Intents: category names sit on the axis, so color carries no identity and stays one hue. */
export function IntentChart({ data }: { data: { label: string; calls: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={Math.max(160, data.length * 34)}>
      <BarChart data={data} layout="vertical" margin={{ top: 0, right: 24, bottom: 0, left: 8 }} barCategoryGap={6}>
        <CartesianGrid horizontal={false} stroke={VIZ.grid} />
        <XAxis type="number" {...axisProps} allowDecimals={false} />
        <YAxis type="category" dataKey="label" {...axisProps} width={96} />
        <Tooltip cursor={{ fill: "#f5f5f4" }} content={<ChartTooltip unit="calls" />} />
        <Bar dataKey="calls" fill={VIZ.series} radius={[0, 4, 4, 0]} maxBarSize={20} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Per-turn latency on a call, with the 1 s budget as a reference line. */
export function LatencyChart({ data }: { data: { turn: number; totalMs: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={180}>
      <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -8 }} barCategoryGap={2}>
        <CartesianGrid vertical={false} stroke={VIZ.grid} />
        <XAxis dataKey="turn" {...axisProps} />
        <YAxis {...axisProps} unit=" ms" width={64} />
        <ReferenceLine y={1000} stroke={VIZ.axis} strokeDasharray="4 4" label={{ value: "1 s budget", fill: VIZ.axis, fontSize: 11, position: "insideTopRight" }} />
        <Tooltip cursor={{ fill: "#f5f5f4" }} content={<ChartTooltip unit="ms" labelFormat={(l) => `Turn ${l}`} />} />
        <Bar dataKey="totalMs" fill={VIZ.series} radius={[4, 4, 0, 0]} maxBarSize={24} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Sentiment share as one segmented bar with a 2px surface gap, a legend and direct percentage labels. */
export function SentimentBar({ data }: { data: { sentiment: string | null; calls: number }[] }) {
  const order = [
    { key: "positive", label: "Positive", color: VIZ.positive },
    { key: "neutral", label: "Neutral", color: VIZ.neutral },
    { key: "negative", label: "Negative", color: VIZ.negative },
  ];
  const total = data.reduce((s, d) => s + d.calls, 0);
  if (!total) return <p className="text-sm text-stone-400">No analysed calls yet.</p>;
  const rows = order.map((o) => ({ ...o, calls: data.find((d) => d.sentiment === o.key)?.calls ?? 0 }));
  return (
    <div>
      <div className="flex h-4 gap-[2px] overflow-hidden rounded">
        {rows
          .filter((r) => r.calls > 0)
          .map((r) => (
            <div
              key={r.key}
              title={`${r.label}: ${r.calls} calls (${Math.round((r.calls / total) * 100)}%)`}
              style={{ width: `${(r.calls / total) * 100}%`, background: r.color }}
            />
          ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center gap-2 text-stone-700">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: r.color }} />
            {r.label} <span className="font-medium text-stone-900">{Math.round((r.calls / total) * 100)}%</span>
            <span className="text-stone-400">({r.calls})</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
