"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ErrorBar, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Gauge, Loader2, Play, Wand2 } from "lucide-react";
import { AXIS, ChartTooltip, GRID } from "@/components/charts";
import { ErrorState, Explain, Legend, PageHeader, RunStatusBadge, StatTile, Warnings } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox, Input, Label, NativeSelect } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, isActive } from "@/lib/client";
import type { OptimizationRunDetail, RunListItem, SimulationRunDetail } from "@/lib/types";
import { fmtDateTime, fmtDuration, fmtNum } from "@/lib/utils";
import { simulationParametersSchema, type SimulationParameters } from "@/lib/validations/compute";

const DEFAULTS: SimulationParameters = simulationParametersSchema.parse({});

const FIELDS: { group: string; items: [keyof SimulationParameters, string, number?][] }[] = [
  { group: "Horizon", items: [["horizon_days", "Horizon (days)"], ["warmup_days", "Warm-up (days)"], ["operating_hours_per_day", "Operating hrs/day"]] },
  { group: "Resources", items: [["dock_doors", "Dock doors"], ["forklifts", "Forklifts"], ["pickers", "Pickers"]] },
  { group: "Inbound", items: [["inbound_trucks_per_day", "Trucks/day"], ["pallets_per_inbound_truck", "Pallets/truck"], ["unload_minutes_per_pallet", "Unload min/pallet", 0.1], ["dock_setup_minutes", "Dock setup (min)"]] },
  { group: "Outbound orders", items: [["orders_per_day", "Orders/day"], ["lines_per_order_mean", "Lines/order"], ["pick_minutes_per_line", "Pick min/line", 0.1], ["pallets_per_order_mean", "Pallets/order"], ["load_minutes_per_pallet", "Load min/pallet", 0.1]] },
  { group: "Reliability & targets", items: [["forklift_mtbf_hours", "Forklift MTBF (h)"], ["forklift_mttr_hours", "Forklift MTTR (h)", 0.5], ["processing_time_cv", "Task-time CV", 0.05], ["order_sla_hours", "Order SLA (h)"], ["truck_turnaround_target_minutes", "Turnaround target (min)"]] },
];

const KEY_METRICS: [string, string][] = [
  ["avg_dock_wait_minutes", "Avg dock wait"],
  ["p95_dock_wait_minutes", "P95 dock wait"],
  ["avg_truck_turnaround_minutes", "Avg truck turnaround"],
  ["truck_turnaround_within_target_pct", "Turnaround within target"],
  ["avg_order_cycle_hours", "Avg order cycle"],
  ["p95_order_cycle_hours", "P95 order cycle"],
  ["order_sla_attainment_pct", "Order SLA attainment"],
  ["avg_pick_wait_minutes", "Avg pick wait"],
  ["avg_load_wait_minutes", "Avg load wait"],
  ["dock_utilization_pct", "Dock utilisation"],
  ["forklift_utilization_pct", "Forklift utilisation"],
  ["forklift_availability_pct", "Forklift availability"],
  ["picker_utilization_pct", "Picker utilisation"],
  ["forklift_breakdowns", "Forklift breakdowns"],
  ["forklift_downtime_hours", "Forklift downtime"],
  ["avg_dock_queue_length", "Avg dock queue"],
  ["max_dock_queue_length", "Max dock queue"],
  ["avg_pick_queue_length", "Avg pick queue"],
  ["orders_received", "Orders received"],
  ["orders_dispatched", "Orders dispatched"],
  ["orders_open_at_end", "Orders open at end"],
  ["inbound_trucks_completed", "Inbound trucks unloaded"],
  ["pallets_received_per_day", "Pallets received/day"],
  ["pallets_shipped_per_day", "Pallets shipped/day"],
];

function Lab() {
  const router = useRouter();
  const sp = useSearchParams();
  const qc = useQueryClient();
  const runId = sp.get("run") ?? "";
  const [params, setParams] = useState<SimulationParameters>(DEFAULTS);
  const [replications, setReplications] = useState(10);
  const [seed, setSeed] = useState(12345);
  const [confidence, setConfidence] = useState(0.95);
  const [name, setName] = useState("");
  const [facilityCode, setFacilityCode] = useState("");
  const [sourceRun, setSourceRun] = useState("");
  const [deriveNote, setDeriveNote] = useState<string | null>(null);

  const runs = useQuery({
    queryKey: ["simulation-runs"],
    queryFn: () => api<SimulationRunDetail[]>("/api/simulation-runs"),
    refetchInterval: (q) => (q.state.data?.some((r) => isActive(r.status)) ? 3000 : false),
  });
  const run = useQuery({
    queryKey: ["simulation-run", runId],
    queryFn: () => api<SimulationRunDetail>(`/api/simulation-runs/${runId}`),
    enabled: !!runId,
    refetchInterval: (q) => (isActive(q.state.data?.status) ? 1500 : false),
  });
  useEffect(() => {
    if (run.data && !isActive(run.data.status)) qc.invalidateQueries({ queryKey: ["simulation-runs"] });
  }, [run.data?.status, qc, run.data]);

  const optRuns = useQuery({ queryKey: ["optimization-runs"], queryFn: () => api<RunListItem[]>("/api/optimization-runs?limit=100") });
  const optRun = useQuery({
    queryKey: ["optimization-run", sourceRun],
    queryFn: () => api<OptimizationRunDetail>(`/api/optimization-runs/${sourceRun}`),
    enabled: !!sourceRun,
  });

  /** Derive arrival rates from an optimized DC's annual throughput (260 operating days). */
  const derive = () => {
    const f = optRun.data?.facilityResults?.find((x) => x.code === facilityCode);
    if (!f || f.throughput_tons <= 0) return setDeriveNote("Select an optimization run and an open DC with throughput.");
    const daily = f.throughput_tons / 260;
    const tonsPerPallet = 0.8;
    const trucks = daily / (params.pallets_per_inbound_truck * tonsPerPallet);
    const orders = daily / (params.pallets_per_order_mean * tonsPerPallet);
    setParams({ ...params, inbound_trucks_per_day: Math.round(trucks * 10) / 10, orders_per_day: Math.round(orders * 10) / 10 });
    setDeriveNote(`${f.code}: ${fmtNum(f.throughput_tons)} t/yr ÷ 260 days = ${fmtNum(daily, 1)} t/day at ~${tonsPerPallet} t/pallet → ${trucks.toFixed(1)} inbound trucks/day, ${orders.toFixed(1)} orders/day.`);
  };

  const launch = useMutation({
    mutationFn: () => {
      const parsed = simulationParametersSchema.safeParse(params);
      if (!parsed.success) throw new Error(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
      return api<{ runId: string }>("/api/simulation-runs", {
        method: "POST",
        json: { name: name || undefined, facilityCode: facilityCode || null, parameters: parsed.data, replications, baseSeed: seed, confidenceLevel: confidence },
      });
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["simulation-runs"] });
      router.replace(`/simulation?run=${r.runId}`);
    },
  });

  const loadParams = () => {
    if (!run.data) return;
    setParams({ ...DEFAULTS, ...(run.data.parameters as Partial<SimulationParameters>) });
    setReplications(run.data.replications);
    setSeed(run.data.baseSeed);
    setConfidence(run.data.confidenceLevel);
  };

  const r = run.data;
  const m = r?.summary?.metrics;
  const units = r?.summary?.units ?? {};
  const ciPct = Math.round((r?.summary?.confidenceLevel ?? 0.95) * 100);
  const util = m
    ? (["dock_utilization_pct", "forklift_utilization_pct", "picker_utilization_pct"] as const).map((k, i) => ({
        resource: ["Dock doors", "Forklifts", "Pickers"][i],
        mean: m[k]?.mean ?? 0,
        err: m[k]?.ci_high != null && m[k]?.mean != null ? m[k].ci_high! - m[k].mean! : 0,
      }))
    : [];
  const fmtMetric = (k: string, v: number | null | undefined) => (v == null ? "—" : `${fmtNum(v, Math.abs(v) < 100 ? 1 : 0)}${units[k] === "%" ? "%" : ""}`);

  return (
    <>
      <PageHeader
        title="Simulation Lab"
        description="Discrete-event (SimPy) model of a distribution center: truck arrivals, dock doors, forklifts with breakdowns and repairs, picking, loading and dispatch. Replicated with independent seeds."
        actions={
          <Button size="sm" onClick={() => launch.mutate()} disabled={launch.isPending || isActive(r?.status)}>
            {launch.isPending || isActive(r?.status) ? <Loader2 className="animate-spin" /> : <Play />} Run simulation
          </Button>
        }
      />
      {launch.error && <div className="mb-3"><ErrorState error={launch.error} /></div>}
      <div className="grid gap-4 xl:grid-cols-[340px_1fr]">
        <Card>
          <CardHeader><CardTitle>Parameters</CardTitle><CardDescription>Units in labels · times in minutes unless stated</CardDescription></CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="space-y-2 rounded-md border bg-muted/40 p-2.5">
              <div className="flex items-center gap-1.5 text-xs font-medium"><Wand2 className="size-3.5" /> Derive load from an optimized DC</div>
              <NativeSelect value={sourceRun} onChange={(e) => setSourceRun(e.target.value)} aria-label="Optimization run">
                <option value="">Optimization run…</option>
                {(optRuns.data ?? []).filter((x) => x.status === "SUCCEEDED" && x.totalAnnualCostUsd != null).map((x) => (
                  <option key={x.id} value={x.id}>{x.scenario.name} · {new Date(x.createdAt).toLocaleDateString()}</option>
                ))}
              </NativeSelect>
              <NativeSelect value={facilityCode} onChange={(e) => setFacilityCode(e.target.value)} aria-label="Facility">
                <option value="">Facility (optional link)…</option>
                {(optRun.data?.facilityResults ?? []).filter((f) => f.is_open).map((f) => (
                  <option key={f.code} value={f.code}>{f.code} · {fmtNum(f.throughput_tons)} t/yr</option>
                ))}
              </NativeSelect>
              <Button size="sm" variant="outline" className="w-full" onClick={derive} disabled={!facilityCode || !optRun.data}>Apply throughput</Button>
              {deriveNote && <p className="text-[11px] text-muted-foreground">{deriveNote}</p>}
            </div>
            {FIELDS.map((g) => (
              <fieldset key={g.group} className="space-y-2">
                <legend className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{g.group}</legend>
                <div className="grid grid-cols-2 gap-2">
                  {g.items.map(([k, label, step]) => (
                    <div key={k} className="space-y-1">
                      <Label htmlFor={k}>{label}</Label>
                      <Input id={k} type="number" step={step ?? 1} value={params[k] as number}
                        onChange={(e) => setParams({ ...params, [k]: Number(e.target.value) })} />
                    </div>
                  ))}
                </div>
              </fieldset>
            ))}
            <label className="flex items-center gap-2 text-xs">
              <Checkbox checked={params.enable_breakdowns} onChange={(e) => setParams({ ...params, enable_breakdowns: e.target.checked })} />
              Forklift breakdowns & repairs
            </label>
            <fieldset className="space-y-2">
              <legend className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Experiment</legend>
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1"><Label htmlFor="reps">Replications</Label><Input id="reps" type="number" min={1} max={200} value={replications} onChange={(e) => setReplications(Number(e.target.value))} /></div>
                <div className="space-y-1"><Label htmlFor="seed">Base seed</Label><Input id="seed" type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value))} /></div>
                <div className="space-y-1"><Label htmlFor="conf">Confidence</Label><Input id="conf" type="number" step={0.01} min={0.8} max={0.99} value={confidence} onChange={(e) => setConfidence(Number(e.target.value))} /></div>
              </div>
              <div className="space-y-1"><Label htmlFor="name">Run name</Label><Input id="name" value={name} placeholder="optional" onChange={(e) => setName(e.target.value)} /></div>
            </fieldset>
          </CardContent>
        </Card>

        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle>Runs</CardTitle>
              <div className="flex items-center gap-2">
                <NativeSelect className="w-80" value={runId} onChange={(e) => router.replace(`/simulation?run=${e.target.value}`)} aria-label="Simulation run">
                  <option value="">Select a run…</option>
                  {(runs.data ?? []).map((x) => (
                    <option key={x.id} value={x.id}>{fmtDateTime(x.createdAt)} · {x.name ?? x.facilityCode ?? "unnamed"} · {x.status}</option>
                  ))}
                </NativeSelect>
                {r && <Button size="sm" variant="outline" onClick={loadParams}>Load parameters</Button>}
              </div>
            </CardHeader>
            {r && (
              <CardContent className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <RunStatusBadge status={r.status} />
                <span>{r.replications} replications · seed {r.baseSeed} · {ciPct}% CI</span>
                {r.runtimeMs != null && <span>compute {fmtDuration(r.runtimeMs)}</span>}
                {r.facilityCode && <span>facility {r.facilityCode}</span>}
              </CardContent>
            )}
          </Card>

          {run.isLoading && runId && <Skeleton className="h-64" />}
          {r && isActive(r.status) && (
            <Card className="flex items-center gap-3 p-6 text-sm"><Loader2 className="size-5 animate-spin text-primary" /> Simulating replications on the compute service…</Card>
          )}
          {r && (r.status === "FAILED" || r.status === "TIMED_OUT") && <ErrorState error={r.errorMessage ?? r.status} />}
          {r?.status === "SUCCEEDED" && m && (
            <>
              <Warnings items={r.warnings} />
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatTile label="Bottleneck" value={<span className="flex items-center gap-1.5"><Gauge className="size-5" />{r.summary?.bottleneck ?? "—"}</span>} sub="Highest mean utilisation" />
                <StatTile label="Avg truck turnaround" value={`${fmtNum(m.avg_truck_turnaround_minutes?.mean, 0)} min`} sub={`${ciPct}% CI ${fmtNum(m.avg_truck_turnaround_minutes?.ci_low, 0)}–${fmtNum(m.avg_truck_turnaround_minutes?.ci_high, 0)}`} />
                <StatTile label="Order SLA attainment" value={`${fmtNum(m.order_sla_attainment_pct?.mean, 1)}%`} sub={`${ciPct}% CI ${fmtNum(m.order_sla_attainment_pct?.ci_low, 1)}–${fmtNum(m.order_sla_attainment_pct?.ci_high, 1)}`} />
                <StatTile label="Avg order cycle" value={`${fmtNum(m.avg_order_cycle_hours?.mean, 1)} h`} sub={`P95 ${fmtNum(m.p95_order_cycle_hours?.mean, 1)} h`} />
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader><CardTitle>Resource utilisation</CardTitle><CardDescription>Mean across replications · whiskers = {ciPct}% CI</CardDescription></CardHeader>
                  <CardContent>
                    <ResponsiveContainer width="100%" height={220}>
                      <BarChart data={util} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid {...GRID} />
                        <XAxis dataKey="resource" {...AXIS} />
                        <YAxis {...AXIS} domain={[0, 100]} tickFormatter={(v) => `${v}%`} width={40} />
                        <Tooltip cursor={{ fill: "var(--muted)" }} content={(p) => <ChartTooltip {...p} format={(v) => `${v.toFixed(1)}%`} />} />
                        <Bar dataKey="mean" name="Utilisation" fill="var(--series-1)" radius={[4, 4, 0, 0]} barSize={40}>
                          <ErrorBar dataKey="err" width={6} stroke="var(--foreground)" strokeWidth={1.5} />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader><CardTitle>Queues over time — replication 1</CardTitle><CardDescription>Hourly samples after warm-up · count of waiting trucks/orders</CardDescription></CardHeader>
                  <CardContent>
                    <ResponsiveContainer width="100%" height={196}>
                      <LineChart data={r.timeSeries ?? []} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid {...GRID} />
                        <XAxis dataKey="hour" {...AXIS} tickFormatter={(h) => `d${Math.floor(h / 24)}`} minTickGap={30} />
                        <YAxis {...AXIS} allowDecimals={false} width={32} />
                        <Tooltip content={(p) => <ChartTooltip {...p} labelFormat={(h) => `Hour ${h}`} />} />
                        <Line type="stepAfter" dataKey="dock_queue" name="Dock queue" stroke="var(--series-1)" strokeWidth={2} dot={false} />
                        <Line type="stepAfter" dataKey="pick_queue" name="Pick queue" stroke="var(--series-2)" strokeWidth={2} dot={false} />
                        <Line type="stepAfter" dataKey="forklifts_down" name="Forklifts down" stroke="var(--series-3)" strokeWidth={2} dot={false} />
                      </LineChart>
                    </ResponsiveContainer>
                    <Legend items={[{ label: "Dock queue", color: "var(--series-1)", shape: "line" }, { label: "Pick queue", color: "var(--series-2)", shape: "line" }, { label: "Forklifts down", color: "var(--series-3)", shape: "line" }]} />
                  </CardContent>
                </Card>
              </div>
              <Card>
                <CardHeader><CardTitle>Event-derived metrics</CardTitle><CardDescription>Across {r.replications} replications (post-warm-up observations) · t-distribution confidence intervals</CardDescription></CardHeader>
                <CardContent className="p-0 px-2">
                  <Table>
                    <TableHeader><TableRow><TableHead>Metric</TableHead><TableHead>Unit</TableHead><TableHead className="text-right">Mean</TableHead><TableHead className="text-right">Std</TableHead><TableHead className="text-right">{ciPct}% CI</TableHead><TableHead className="text-right">Min – Max</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {KEY_METRICS.map(([k, label]) => {
                        const s = m[k];
                        if (!s) return null;
                        return (
                          <TableRow key={k}>
                            <TableCell>{label}</TableCell>
                            <TableCell className="text-muted-foreground">{units[k]}</TableCell>
                            <TableCell className="text-right font-medium">{fmtMetric(k, s.mean)}</TableCell>
                            <TableCell className="text-right">{fmtNum(s.std, 2)}</TableCell>
                            <TableCell className="text-right">{s.ci_low != null ? `${fmtNum(s.ci_low, 1)} – ${fmtNum(s.ci_high, 1)}` : "—"}</TableCell>
                            <TableCell className="text-right">{s.min != null ? `${fmtNum(s.min, 1)} – ${fmtNum(s.max, 1)}` : "—"}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
              <Card>
                <CardHeader><CardTitle>Replications</CardTitle><CardDescription>Seeds are recorded — re-running with the same base seed reproduces every replication exactly</CardDescription></CardHeader>
                <CardContent className="max-h-72 overflow-auto p-0 px-2">
                  <Table>
                    <TableHeader><TableRow><TableHead>#</TableHead><TableHead>Seed</TableHead><TableHead className="text-right">Dock wait</TableHead><TableHead className="text-right">Turnaround</TableHead><TableHead className="text-right">Order cycle h</TableHead><TableHead className="text-right">SLA %</TableHead><TableHead className="text-right">Breakdowns</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {r.results.map((x) => (
                        <TableRow key={x.replication}>
                          <TableCell>{x.replication + 1}</TableCell><TableCell>{x.seed}</TableCell>
                          <TableCell className="text-right">{fmtNum(x.metrics.avg_dock_wait_minutes, 1)}</TableCell>
                          <TableCell className="text-right">{fmtNum(x.metrics.avg_truck_turnaround_minutes, 1)}</TableCell>
                          <TableCell className="text-right">{fmtNum(x.metrics.avg_order_cycle_hours, 2)}</TableCell>
                          <TableCell className="text-right">{fmtNum(x.metrics.order_sla_attainment_pct, 1)}</TableCell>
                          <TableCell className="text-right">{fmtNum(x.metrics.forklift_breakdowns)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </>
          )}
          {!runId && <Card className="p-8 text-center text-sm text-muted-foreground">Configure parameters and press <strong>Run simulation</strong>, or select a previous run.</Card>}
          <Explain>
            <p>Each replication runs an independent SimPy event simulation (seed = base seed + replication × 7919). Inbound trucks and outbound orders arrive as Poisson processes inside the daily operating window; task times are Gamma-distributed with the configured coefficient of variation.</p>
            <p>Forklifts fail after exponential operating intervals (MTBF) and are seized for repair (MTTR) once their current task ends. Utilisation and queue lengths are time-weighted state averages after warm-up; waits, cycle times and SLA attainment come from individual entity timestamps.</p>
            <p>Confidence intervals: mean ± t<sub>(1+c)/2, n−1</sub> · s / √n across replications.</p>
          </Explain>
        </div>
      </div>
    </>
  );
}

export default function SimulationPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Lab />
    </Suspense>
  );
}
