"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Area, Bar, BarChart, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowRight, Loader2, Play } from "lucide-react";
import { AXIS, ChartTooltip, GRID, kTons, shortMonth } from "@/components/charts";
import { ErrorState, Explain, Legend, PageHeader, RunStatusBadge, StatTile, SyntheticBanner, Warnings } from "@/components/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, isActive } from "@/lib/client";
import type { ForecastPoint, ForecastRunDetail } from "@/lib/types";
import { fmtDateTime, fmtDuration, fmtPct, fmtTons } from "@/lib/utils";

const METHOD_LABEL: Record<string, string> = {
  auto: "Auto (validation-selected)",
  seasonal_naive: "Seasonal naive",
  holt_winters: "Holt-Winters",
  holt_winters_damped: "Holt-Winters (damped trend)",
  naive_mean: "Naive mean (short history)",
};

type ChartRow = { period: string; history?: number; forecast?: number; band?: [number, number] };

function mergeSeries(history: { period: string; tons: number }[], forecast: ForecastPoint[]): ChartRow[] {
  const rows: ChartRow[] = history.map((h) => ({ period: h.period, history: h.tons }));
  if (rows.length && forecast.length) rows[rows.length - 1].forecast = rows[rows.length - 1].history; // visual join
  for (const f of forecast) rows.push({ period: f.period, forecast: f.forecast, band: [f.lower, f.upper] });
  return rows;
}

function ForecastChart({ data, level, height = 280 }: { data: ChartRow[]; level: number; height?: number }) {
  const boundary = data.find((d) => d.band)?.period;
  return (
    <>
      <ResponsiveContainer width="100%" height={height}>
        <ComposedChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid {...GRID} />
          <XAxis dataKey="period" {...AXIS} tickFormatter={shortMonth} minTickGap={24} />
          <YAxis {...AXIS} tickFormatter={kTons} width={44} />
          <Tooltip content={(p) => <ChartTooltip {...p} format={(v) => fmtTons(v)} labelFormat={shortMonth} />} />
          <Area dataKey="band" name={`${Math.round(level * 100)}% interval`} stroke="none" fill="var(--series-1)" fillOpacity={0.15} isAnimationActive={false} />
          <Line dataKey="history" name="Actual" stroke="var(--chart-muted)" strokeWidth={2} dot={false} connectNulls={false} />
          <Line dataKey="forecast" name="Forecast" stroke="var(--series-1)" strokeWidth={2} strokeDasharray="5 3" dot={false} />
          {boundary && <ReferenceLine x={boundary} stroke="var(--chart-axis)" strokeDasharray="2 2" />}
        </ComposedChart>
      </ResponsiveContainer>
      <Legend items={[
        { label: "Actual", color: "var(--chart-muted)", shape: "line" },
        { label: "Forecast", color: "var(--series-1)", shape: "line" },
        { label: `${Math.round(level * 100)}% prediction interval`, color: "color-mix(in srgb, var(--series-1) 25%, transparent)", shape: "square" },
      ]} />
    </>
  );
}

function Forecasting() {
  const router = useRouter();
  const sp = useSearchParams();
  const qc = useQueryClient();
  const runId = sp.get("run") ?? "";
  const [form, setForm] = useState({ name: "", horizonMonths: 12, method: "auto", annualGrowthPct: 0, intervalLevel: 0.8, holdoutMonths: 6, validationFolds: 2, level: "customer_product" });
  const [seriesKey, setSeriesKey] = useState("");

  const runs = useQuery({
    queryKey: ["forecast-runs"],
    queryFn: () => api<ForecastRunDetail[]>("/api/forecast-runs"),
    refetchInterval: (q) => (q.state.data?.some((r) => isActive(r.status)) ? 3000 : false),
  });
  const [customer, sku] = seriesKey ? seriesKey.split("|") : ["", ""];
  const run = useQuery({
    queryKey: ["forecast-run", runId, seriesKey],
    queryFn: () => api<ForecastRunDetail>(`/api/forecast-runs/${runId}${seriesKey ? `?customer=${encodeURIComponent(customer)}&sku=${encodeURIComponent(sku)}` : ""}`),
    enabled: !!runId,
    refetchInterval: (q) => (isActive(q.state.data?.status) ? 2000 : false),
  });
  useEffect(() => {
    if (run.data && !isActive(run.data.status)) qc.invalidateQueries({ queryKey: ["forecast-runs"] });
  }, [run.data?.status, qc, run.data]);
  useEffect(() => setSeriesKey(""), [runId]);

  const launch = useMutation({
    mutationFn: () => api<{ runId: string }>("/api/forecast-runs", { method: "POST", json: { ...form, name: form.name || undefined } }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["forecast-runs"] });
      router.replace(`/forecasting?run=${r.runId}`);
    },
  });
  const toScenario = useMutation({
    mutationFn: (fr: ForecastRunDetail) =>
      api<{ id: string }>("/api/scenarios", {
        method: "POST",
        json: {
          name: `Forecast-driven network (${fr.name ?? fr.id.slice(-6)})`,
          type: "CUSTOM",
          description: `Demand = next 12 months of forecast run ${fr.id} (${fr.method}, ${fr.annualGrowthPct}% growth). Optimizer may open up to 3 candidates.`,
          parameters: { demandSource: "FORECAST", forecastRunId: fr.id, candidateCodes: null, maxNewWarehouses: 3 },
        },
      }),
    onSuccess: (s) => {
      qc.invalidateQueries({ queryKey: ["scenarios"] });
      router.push(`/optimization?scenario=${s.id}`);
    },
  });

  const r = run.data;
  const s = r?.summary;
  const aggData = useMemo(() => (r && s ? mergeSeries(r.totalHistory, s.aggregate.points) : []), [r, s]);
  const seriesData = useMemo(() => (r?.series ? mergeSeries(r.series.history, r.series.forecast) : []), [r]);
  const next12 = s ? s.series.reduce((a, x) => a + x.next12, 0) : 0;
  const last12 = s ? s.series.reduce((a, x) => a + x.last12, 0) : 0;
  const best = r?.validation?.summary?.filter((v) => v.wape_pct != null).sort((a, b) => a.wape_pct! - b.wape_pct!)[0];

  return (
    <>
      <PageHeader
        title="Demand Forecasting"
        description="Statistical monthly forecasts by region × product with seasonality, growth scenarios, prediction intervals and rolling-origin validation. Forecasts can drive the optimization model."
        actions={
          <Button size="sm" onClick={() => launch.mutate()} disabled={launch.isPending || isActive(r?.status)}>
            {launch.isPending || isActive(r?.status) ? <Loader2 className="animate-spin" /> : <Play />} Run forecast
          </Button>
        }
      />
      <SyntheticBanner />
      {launch.error && <div className="mb-3"><ErrorState error={launch.error} /></div>}
      <div className="grid gap-4 xl:grid-cols-[300px_1fr]">
        <Card>
          <CardHeader><CardTitle>Forecast settings</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="space-y-1">
              <Label>Horizon</Label>
              <div className="flex gap-1">
                {[3, 6, 12].map((h) => (
                  <Button key={h} type="button" size="sm" variant={form.horizonMonths === h ? "default" : "outline"} onClick={() => setForm({ ...form, horizonMonths: h })}>{h} mo</Button>
                ))}
                <Input type="number" min={1} max={36} value={form.horizonMonths} onChange={(e) => setForm({ ...form, horizonMonths: Number(e.target.value) })} className="w-16" aria-label="Custom horizon" />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="method">Method</Label>
              <NativeSelect id="method" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
                {["auto", "seasonal_naive", "holt_winters", "holt_winters_damped"].map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label htmlFor="level">Aggregation level</Label>
              <NativeSelect id="level" value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value })}>
                <option value="customer_product">Region × product (optimization-ready)</option>
                <option value="customer">Region</option>
                <option value="product">Product</option>
                <option value="total">Total network</option>
              </NativeSelect>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1"><Label htmlFor="g">Growth scenario (%/yr)</Label><Input id="g" type="number" step={1} value={form.annualGrowthPct} onChange={(e) => setForm({ ...form, annualGrowthPct: Number(e.target.value) })} /></div>
              <div className="space-y-1"><Label htmlFor="il">Interval level</Label><Input id="il" type="number" step={0.05} min={0.55} max={0.99} value={form.intervalLevel} onChange={(e) => setForm({ ...form, intervalLevel: Number(e.target.value) })} /></div>
              <div className="space-y-1"><Label htmlFor="ho">Holdout (months)</Label><Input id="ho" type="number" min={1} max={24} value={form.holdoutMonths} onChange={(e) => setForm({ ...form, holdoutMonths: Number(e.target.value) })} /></div>
              <div className="space-y-1"><Label htmlFor="fo">Validation folds</Label><Input id="fo" type="number" min={1} max={6} value={form.validationFolds} onChange={(e) => setForm({ ...form, validationFolds: Number(e.target.value) })} /></div>
            </div>
            <div className="space-y-1"><Label htmlFor="fn">Run name</Label><Input id="fn" placeholder="optional" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
            <div className="space-y-1 border-t pt-3">
              <Label htmlFor="frun">Previous runs</Label>
              <NativeSelect id="frun" value={runId} onChange={(e) => router.replace(`/forecasting?run=${e.target.value}`)}>
                <option value="">Select…</option>
                {(runs.data ?? []).map((x) => <option key={x.id} value={x.id}>{fmtDateTime(x.createdAt)} · {x.name ?? `${x.horizonMonths} mo ${x.method}`} · {x.status}</option>)}
              </NativeSelect>
            </div>
          </CardContent>
        </Card>

        <div className="min-w-0 space-y-4">
          {run.isLoading && runId && <Skeleton className="h-64" />}
          {r && (
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              <RunStatusBadge status={r.status} />
              <span>{r.horizonMonths}-month horizon · {METHOD_LABEL[r.method]} · {r.level.replace("_", " × ")} · growth {r.annualGrowthPct}%/yr</span>
              {r.runtimeMs != null && <span>compute {fmtDuration(r.runtimeMs)}</span>}
            </div>
          )}
          {r && isActive(r.status) && <Card className="flex items-center gap-3 p-6 text-sm"><Loader2 className="size-5 animate-spin text-primary" /> Fitting and validating models on the compute service…</Card>}
          {r && (r.status === "FAILED" || r.status === "TIMED_OUT") && <ErrorState error={r.errorMessage ?? r.status} />}
          {r?.status === "SUCCEEDED" && s && (
            <>
              <Warnings items={r.warnings} />
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatTile label="Next 12 months" value={fmtTons(next12)} sub={`vs ${fmtTons(last12)} last 12 months (${last12 ? (((next12 - last12) / last12) * 100).toFixed(1) : "—"}%)`} />
                <StatTile label="Series forecast" value={s.series.length} sub={Object.entries(r.validation?.methodCounts ?? {}).map(([m, n]) => `${n} ${METHOD_LABEL[m] ?? m}`).join(" · ")} />
                <StatTile label="Best validated WAPE" value={best ? fmtPct(best.wape_pct) : "—"} sub={best ? `${METHOD_LABEL[best.method]} · ${best.folds} fold-series` : undefined} />
                <StatTile label="Bias (best method)" value={best ? fmtPct(best.bias_pct) : "—"} sub="+ = over-forecast on holdout" />
              </div>
              <Card>
                <CardHeader className="flex-row flex-wrap items-start justify-between gap-2">
                  <div>
                    <CardTitle>Total network demand — history & forecast</CardTitle>
                    <CardDescription>Short tons per month · {s.aggregate.interval_note}</CardDescription>
                  </div>
                  {r.level === "customer_product" && (
                    <Button size="sm" variant="outline" onClick={() => toScenario.mutate(r)} disabled={toScenario.isPending}>
                      Use in optimization scenario <ArrowRight />
                    </Button>
                  )}
                </CardHeader>
                <CardContent><ForecastChart data={aggData} level={r.intervalLevel} /></CardContent>
              </Card>
              {toScenario.error && <ErrorState error={toScenario.error} />}
              <div className="grid gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader><CardTitle>Time-based validation</CardTitle><CardDescription>Rolling-origin holdout ({r.holdoutMonths} months per fold), errors pooled across series</CardDescription></CardHeader>
                  <CardContent className="p-0 px-2">
                    <Table>
                      <TableHeader><TableRow><TableHead>Method</TableHead><TableHead className="text-right">WAPE</TableHead><TableHead className="text-right">MAPE</TableHead><TableHead className="text-right">RMSE (t)</TableHead><TableHead className="text-right">Bias</TableHead><TableHead className="text-right">Chosen for</TableHead></TableRow></TableHeader>
                      <TableBody>
                        {(r.validation?.summary ?? []).map((v) => (
                          <TableRow key={v.method}>
                            <TableCell>{METHOD_LABEL[v.method] ?? v.method}{best?.method === v.method && <Badge variant="good" className="ml-1.5">best</Badge>}</TableCell>
                            <TableCell className="text-right">{fmtPct(v.wape_pct)}</TableCell>
                            <TableCell className="text-right">{fmtPct(v.mape_pct)}</TableCell>
                            <TableCell className="text-right">{v.rmse?.toFixed(1) ?? "—"}</TableCell>
                            <TableCell className="text-right">{fmtPct(v.bias_pct)}</TableCell>
                            <TableCell className="text-right">{r.validation?.methodCounts[v.method] ?? 0} series</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader><CardTitle>Seasonal profile</CardTitle><CardDescription>Multiplicative index of total demand (ratio to centred 12-month moving average)</CardDescription></CardHeader>
                  <CardContent>
                    <ResponsiveContainer width="100%" height={190}>
                      <BarChart data={s.aggregate.seasonal_index.map((v, i) => ({ m: ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"][i], month: i, v }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid {...GRID} />
                        <XAxis dataKey="m" {...AXIS} />
                        <YAxis {...AXIS} domain={[0, "auto"]} width={36} tickFormatter={(v) => v.toFixed(1)} />
                        <ReferenceLine y={1} stroke="var(--chart-axis)" />
                        <Tooltip cursor={{ fill: "var(--muted)" }} content={(p) => <ChartTooltip {...p} format={(v) => `${v.toFixed(3)}×`} />} />
                        <Bar dataKey="v" name="Index" fill="var(--series-1)" radius={[4, 4, 0, 0]} barSize={16} />
                      </BarChart>
                    </ResponsiveContainer>
                  </CardContent>
                </Card>
              </div>
              <Card>
                <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
                  <div><CardTitle>Series explorer</CardTitle><CardDescription>Select a series to view history, forecast and interval</CardDescription></div>
                  <NativeSelect className="w-72" value={seriesKey} onChange={(e) => setSeriesKey(e.target.value)} aria-label="Series">
                    <option value="">Choose a series…</option>
                    {s.series.map((x) => <option key={x.key} value={`${x.customerCode ?? "ALL"}|${x.sku ?? "ALL"}`}>{x.key.replace("|", " · ")}</option>)}
                  </NativeSelect>
                </CardHeader>
                <CardContent className="space-y-3">
                  {r.series && <ForecastChart data={seriesData} level={r.intervalLevel} height={240} />}
                  <div className="max-h-72 overflow-auto">
                    <Table>
                      <TableHeader><TableRow><TableHead>Series</TableHead><TableHead>Method</TableHead><TableHead>Why</TableHead><TableHead className="text-right">Last 12 mo</TableHead><TableHead className="text-right">Next 12 mo</TableHead><TableHead className="text-right">Change</TableHead></TableRow></TableHeader>
                      <TableBody>
                        {s.series.slice().sort((a, b) => b.next12 - a.next12).map((x) => (
                          <TableRow key={x.key} className="cursor-pointer" onClick={() => setSeriesKey(`${x.customerCode ?? "ALL"}|${x.sku ?? "ALL"}`)}>
                            <TableCell>{x.key.replace("|", " · ")}</TableCell>
                            <TableCell>{METHOD_LABEL[x.method] ?? x.method}</TableCell>
                            <TableCell className="text-muted-foreground">{x.reason}</TableCell>
                            <TableCell className="text-right">{fmtTons(x.last12)}</TableCell>
                            <TableCell className="text-right">{fmtTons(x.next12)}</TableCell>
                            <TableCell className="text-right">{x.last12 ? `${(((x.next12 - x.last12) / x.last12) * 100).toFixed(1)}%` : "—"}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>
            </>
          )}
          {!runId && <Card className="p-8 text-center text-sm text-muted-foreground">Configure and press <strong>Run forecast</strong>, or select a previous run.</Card>}
          <Explain>
            <p><strong>Methods.</strong> Seasonal naive (same month last year) is the baseline. Holt-Winters exponential smoothing with additive trend and multiplicative seasonality (additive if any month is zero), optionally with a damped trend, fitted by maximum likelihood (statsmodels).</p>
            <p><strong>Validation.</strong> Rolling-origin: for each fold the model is fitted only on data before the origin and scored on the next holdout months. With “Auto”, each series uses the method with the lowest pooled WAPE.</p>
            <p><strong>Uncertainty.</strong> Intervals are quantiles of simulated future paths. The aggregate interval sums paths across series (assumes independent errors, so it is likely narrower than reality).</p>
            <p><strong>Growth scenario.</strong> Multiplies the statistical forecast by (1 + g)^(h/12) for month h, on top of any trend the model detected.</p>
          </Explain>
        </div>
      </div>
    </>
  );
}

export default function ForecastingPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Forecasting />
    </Suspense>
  );
}
