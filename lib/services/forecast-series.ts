/**
 * Pure: turn sparse monthly demand rows into contiguous series per level.
 * Missing months inside the history window are zero-filled (no demand).
 */
export type ForecastLevel = "customer_product" | "customer" | "product" | "total";

export type DemandRow = { customerCode: string; sku: string; period: string; tons: number }; // period YYYY-MM

export type SeriesInput = { key: string; customer_code: string; sku: string; start: string; values: number[] };

export function monthIndex(period: string): number {
  return Number(period.slice(0, 4)) * 12 + Number(period.slice(5, 7)) - 1;
}

export function monthFromIndex(idx: number): string {
  return `${String(Math.floor(idx / 12)).padStart(4, "0")}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

export function buildSeries(rows: DemandRow[], level: ForecastLevel): SeriesInput[] {
  if (!rows.length) return [];
  let min = Infinity;
  let max = -Infinity;
  for (const r of rows) {
    const i = monthIndex(r.period);
    min = Math.min(min, i);
    max = Math.max(max, i);
  }
  const len = max - min + 1;
  const series = new Map<string, SeriesInput>();
  for (const r of rows) {
    const customer = level === "customer_product" || level === "customer" ? r.customerCode : "ALL";
    const sku = level === "customer_product" || level === "product" ? r.sku : "ALL";
    const key = `${customer}|${sku}`;
    let s = series.get(key);
    if (!s) {
      s = { key, customer_code: customer, sku, start: monthFromIndex(min), values: new Array(len).fill(0) };
      series.set(key, s);
    }
    s.values[monthIndex(r.period) - min] += r.tons;
  }
  return [...series.values()]
    .map((s) => ({ ...s, values: s.values.map((v) => Math.round(v * 1000) / 1000) }))
    .sort((a, b) => a.key.localeCompare(b.key));
}
