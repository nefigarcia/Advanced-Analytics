"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowRight } from "lucide-react";
import { AXIS, BAR_RADIUS_H, ChartTooltip, GRID, kTons, mUsd, shortMonth } from "@/components/charts";
import { EmptyState, ErrorState, Legend, PageHeader, RunStatusBadge, SolverStatusBadge, StatTile, SyntheticBanner } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/client";
import { fmtDateTime, fmtNum, fmtPct, fmtTons, fmtUsd, fmtUsdCompact } from "@/lib/utils";
import type { CostBreakdown, FacilityResult, OptimizationKpis } from "@/lib/validations/compute";

type Dashboard = {
  network: { plants: number; existingWarehouses: number; candidateWarehouses: number; customerRegions: number; existingCapacityTons: number };
  demand: {
    last12mTons: number; prior12mTons: number | null; yoyGrowthPct: number | null; capacityCoveragePct: number | null;
    historyFrom: string | null; historyTo: string | null; monthly: { period: string; tons: number }[];
  };
  baseline: {
    scenarioId: string; scenarioName: string;
    run: { id: string; createdAt: string; totalAnnualCostUsd: number; costBreakdown: CostBreakdown; kpis: OptimizationKpis; facilityResults: FacilityResult[]; solverStatus: string; relativeGap: number | null } | null;
  } | null;
  recent: {
    optimization: { id: string; status: string; solverStatus: string | null; totalAnnualCostUsd: number | null; createdAt: string; scenario: { id: string; name: string } }[];
    simulation: { id: string; name: string | null; status: string; facilityCode: string | null; createdAt: string }[];
    forecast: { id: string; name: string | null; status: string; horizonMonths: number; createdAt: string }[];
  };
};

const COST_LABELS: [keyof CostBreakdown, string][] = [
  ["outbound_transport_usd", "Outbound freight"],
  ["inbound_transport_usd", "Inbound freight"],
  ["fixed_facility_usd", "Facility fixed"],
  ["handling_usd", "Handling"],
  ["inventory_carrying_usd", "Inventory carrying"],
  ["annualized_capex_usd", "Capex (annualised)"],
  ["unmet_demand_penalty_usd", "Unmet-demand penalty"],
];

export default function DashboardPage() {
  const q = useQuery({ queryKey: ["dashboard"], queryFn: () => api<Dashboard>("/api/dashboard") });
  const d = q.data;
  const run = d?.baseline?.run;

  return (
    <>
      <PageHeader
        title="Overview"
        description="Kingspan Roofing + Waterproofing North America — distribution network health, demand and current-network economics."
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/optimization">Optimization Studio <ArrowRight /></Link>
          </Button>
        }
      />
      <SyntheticBanner />
      {q.error && <ErrorState error={q.error} hint="Check DATABASE_URL in .env, run `npm run db:migrate:deploy` and `npm run db:seed`." />}
      {q.isLoading && <Skeleton className="h-28 w-full" />}
      {d && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-6">
            <StatTile
              label="Demand, last 12 months"
              value={fmtTons(d.demand.last12mTons)}
              sub={d.demand.yoyGrowthPct != null ? `${d.demand.yoyGrowthPct >= 0 ? "+" : ""}${d.demand.yoyGrowthPct.toFixed(1)}% vs prior 12 months` : `${d.demand.historyFrom ?? "—"} – ${d.demand.historyTo ?? "—"}`}
            />
            <StatTile
              label="Existing DC capacity"
              value={fmtTons(d.network.existingCapacityTons)}
              sub={`${fmtPct(d.demand.capacityCoveragePct, 0)} of trailing demand`}
              tone={d.demand.capacityCoveragePct != null && d.demand.capacityCoveragePct < 110 ? "critical" : undefined}
            />
            <StatTile label="Network" value={`${d.network.existingWarehouses} DCs`} sub={`${d.network.plants} plants · ${d.network.candidateWarehouses} candidates · ${d.network.customerRegions} regions`} />
            <StatTile label="Annual logistics cost" value={run ? fmtUsdCompact(run.totalAnnualCostUsd) : "—"} sub={run ? "Current network, optimal flows" : "Run the baseline scenario"} />
            <StatTile label="Cost per ton" value={run ? fmtUsd(run.kpis.logistics_cost_per_ton_usd) : "—"} sub={run ? `${fmtNum(run.kpis.weighted_avg_outbound_miles)} avg outbound miles` : undefined} />
            <StatTile
              label="Demand fulfilled"
              value={run ? fmtPct(run.kpis.fulfillment_pct) : "—"}
              sub={run ? `${fmtPct(run.kpis.avg_warehouse_utilization_pct)} avg DC utilisation` : undefined}
              tone={run && run.kpis.fulfillment_pct < 99.5 ? "critical" : undefined}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-5">
            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle>Monthly demand, all regions & products</CardTitle>
                <CardDescription>Short tons per month · persisted demand history</CardDescription>
              </CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={240}>
                  <LineChart data={d.demand.monthly} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid {...GRID} />
                    <XAxis dataKey="period" {...AXIS} tickFormatter={shortMonth} minTickGap={24} />
                    <YAxis {...AXIS} tickFormatter={kTons} width={44} />
                    <Tooltip content={(p) => <ChartTooltip {...p} format={(v) => fmtTons(v)} labelFormat={shortMonth} />} />
                    <Line type="monotone" dataKey="tons" name="Demand" stroke="var(--series-1)" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                  </LineChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Annual cost breakdown — current network</CardTitle>
                <CardDescription>
                  {run ? <>From optimization run {run.id.slice(-6)} · {fmtDateTime(run.createdAt)}</> : "No baseline run yet"}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {run ? (
                  <ResponsiveContainer width="100%" height={240}>
                    <BarChart
                      layout="vertical"
                      data={COST_LABELS.map(([k, label]) => ({ label, value: run.costBreakdown[k] })).filter((x) => x.value > 0)}
                      margin={{ top: 0, right: 16, left: 0, bottom: 0 }}
                    >
                      <CartesianGrid {...GRID} horizontal={false} vertical />
                      <XAxis type="number" {...AXIS} tickFormatter={mUsd} />
                      <YAxis type="category" dataKey="label" {...AXIS} width={118} />
                      <Tooltip cursor={{ fill: "var(--muted)" }} content={(p) => <ChartTooltip {...p} format={fmtUsd} />} />
                      <Bar dataKey="value" name="USD / yr" fill="var(--series-1)" radius={BAR_RADIUS_H} barSize={14} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <EmptyState title="No current-network result">
                    {d.baseline ? (
                      <Button asChild size="sm" className="mt-2"><Link href={`/optimization?scenario=${d.baseline.scenarioId}`}>Run “{d.baseline.scenarioName}”</Link></Button>
                    ) : "Create a BASELINE scenario."}
                  </EmptyState>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-5">
            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle>Warehouse utilisation — current network</CardTitle>
                <CardDescription>Optimized throughput ÷ annual throughput capacity · bars above 90% are flagged</CardDescription>
              </CardHeader>
              <CardContent>
                {run ? (
                  <ResponsiveContainer width="100%" height={220}>
                    <BarChart data={run.facilityResults.filter((f) => f.is_open).map((f) => ({ code: f.code, util: f.utilization_pct }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid {...GRID} />
                      <XAxis dataKey="code" {...AXIS} />
                      <YAxis {...AXIS} domain={[0, 100]} tickFormatter={(v) => `${v}%`} width={40} />
                      <Tooltip cursor={{ fill: "var(--muted)" }} content={(p) => <ChartTooltip {...p} format={(v) => fmtPct(v)} />} />
                      <Bar dataKey="util" name="Utilisation" radius={[4, 4, 0, 0]} barSize={26}>
                        {run.facilityResults.filter((f) => f.is_open).map((f) => (
                          <Cell key={f.code} fill={f.utilization_pct > 90 ? "var(--status-serious)" : "var(--series-1)"} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <EmptyState title="Run the baseline scenario to see utilisation" />
                )}
                {run && (
                  <Legend items={[{ label: "Utilisation ≤ 90%", color: "var(--series-1)", shape: "square" }, { label: "Above 90% — capacity risk", color: "var(--status-serious)", shape: "square" }]} />
                )}
              </CardContent>
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Recent activity</CardTitle>
                <CardDescription>Latest computational runs</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {d.recent.optimization.length === 0 && d.recent.simulation.length === 0 && d.recent.forecast.length === 0 && (
                  <EmptyState title="No runs yet" />
                )}
                {d.recent.optimization.map((r) => (
                  <Link key={r.id} href={`/optimization?scenario=${r.scenario.id}&run=${r.id}`} className="flex items-center gap-2 rounded px-1 py-1 hover:bg-muted">
                    <span className="w-20 shrink-0 text-muted-foreground">Optimization</span>
                    <span className="truncate">{r.scenario.name}</span>
                    <span className="ml-auto flex shrink-0 items-center gap-1.5">
                      {r.solverStatus ? <SolverStatusBadge status={r.solverStatus} /> : <RunStatusBadge status={r.status} />}
                      <span className="tabular w-16 text-right">{fmtUsdCompact(r.totalAnnualCostUsd)}</span>
                    </span>
                  </Link>
                ))}
                {d.recent.simulation.map((r) => (
                  <Link key={r.id} href={`/simulation?run=${r.id}`} className="flex items-center gap-2 rounded px-1 py-1 hover:bg-muted">
                    <span className="w-20 shrink-0 text-muted-foreground">Simulation</span>
                    <span className="truncate">{r.name ?? r.facilityCode ?? r.id.slice(-6)}</span>
                    <span className="ml-auto"><RunStatusBadge status={r.status} /></span>
                  </Link>
                ))}
                {d.recent.forecast.map((r) => (
                  <Link key={r.id} href={`/forecasting?run=${r.id}`} className="flex items-center gap-2 rounded px-1 py-1 hover:bg-muted">
                    <span className="w-20 shrink-0 text-muted-foreground">Forecast</span>
                    <span className="truncate">{r.name ?? `${r.horizonMonths}-month forecast`}</span>
                    <span className="ml-auto"><RunStatusBadge status={r.status} /></span>
                  </Link>
                ))}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
