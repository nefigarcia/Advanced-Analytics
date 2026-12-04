"use client";

/**
 * Chart primitives. Colors come from CSS tokens (validated palette, light &
 * dark); grid/axes are recessive; text stays in ink colors, never series hues.
 */
type TooltipEntry = {
  dataKey?: unknown;
  name?: unknown;
  value?: unknown;
  color?: string;
  type?: string;
};
type TooltipProps = { active?: boolean; payload?: readonly TooltipEntry[]; label?: unknown };

export const AXIS = {
  stroke: "var(--chart-axis)",
  tick: { fill: "var(--chart-muted)", fontSize: 11 },
  tickLine: false,
  axisLine: { stroke: "var(--chart-axis)" },
} as const;

export const GRID = { stroke: "var(--chart-grid)", strokeDasharray: "0", vertical: false } as const;

export const BAR_RADIUS: [number, number, number, number] = [4, 4, 0, 0];
export const BAR_RADIUS_H: [number, number, number, number] = [0, 4, 4, 0];

type Fmt = (v: number) => string;

/** Tooltip content: series swatch + label in ink + value; optional formatter. */
export function ChartTooltip({
  active,
  payload,
  label,
  format,
  labelFormat,
}: TooltipProps & { format?: Fmt; labelFormat?: (l: string) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border bg-popover px-2.5 py-2 text-xs shadow-md">
      {label != null && <div className="mb-1 font-medium">{labelFormat ? labelFormat(String(label)) : String(label)}</div>}
      <div className="space-y-0.5">
        {payload
          .filter((p) => p.value != null && p.type !== "none")
          .map((p, i) => (
            <div key={`${String(p.dataKey)}-${i}`} className="flex items-center gap-2">
              <span className="inline-block size-2 rounded-full" style={{ background: p.color }} />
              <span className="text-muted-foreground">{String(p.name ?? "")}</span>
              <span className="ml-auto pl-3 font-medium tabular">
                {Array.isArray(p.value)
                  ? p.value.map((v) => (format ? format(Number(v)) : v)).join(" – ")
                  : format
                    ? format(Number(p.value))
                    : String(p.value)}
              </span>
            </div>
          ))}
      </div>
    </div>
  );
}

export const shortMonth = (p: string) => {
  const [y, m] = p.split("-");
  return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m) - 1]} ${y.slice(2)}`;
};

export const kTons = (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}K` : v.toFixed(0));
export const mUsd = (v: number) => (Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${(v / 1e3).toFixed(0)}K`);
