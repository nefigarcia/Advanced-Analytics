"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Archive, GitCompareArrows, Loader2, Pencil, Play, Plus } from "lucide-react";
import { AXIS, ChartTooltip, GRID, mUsd } from "@/components/charts";
import { EmptyState, ErrorState, Explain, Legend, PageHeader, RunStatusBadge, SolverStatusBadge, SyntheticBanner } from "@/components/common";
import { ScenarioParametersForm } from "@/components/scenario-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox, Input, Label, NativeSelect, Textarea } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, isActive } from "@/lib/client";
import type { ComparisonRow } from "@/lib/services/comparison";
import type { ScenarioListItem } from "@/lib/types";
import { fmtNum, fmtPct, fmtTons, fmtUsd, fmtUsdCompact } from "@/lib/utils";
import { DEFAULT_PARAMETERS, type ScenarioParameters } from "@/lib/validations/scenario";

const TYPES = ["BASELINE", "NEW_WAREHOUSE", "DEMAND_GROWTH", "FREIGHT_INFLATION", "CAPACITY_REDUCTION", "OPTIMIZED_EXPANSION", "CUSTOM"];
const COMPOSITION: { key: keyof ComparisonRow; label: string; color: string }[] = [
  { key: "transportCostUsd", label: "Transport", color: "var(--series-1)" },
  { key: "facilityCostUsd", label: "Facility (fixed + capex + closing)", color: "var(--series-2)" },
  { key: "handlingCostUsd", label: "Handling", color: "var(--series-3)" },
  { key: "inventoryCostUsd", label: "Inventory carrying", color: "var(--series-4)" },
  { key: "unmetPenaltyUsd", label: "Unmet-demand penalty", color: "var(--series-5)" },
];

type CompareResult = { baselineScenarioId: string | null; rows: ComparisonRow[]; runs: { scenarioId: string; demandBasis: string | null }[] };

function ScenarioEditor({ initial, onDone }: { initial?: ScenarioListItem; onDone: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [type, setType] = useState(initial?.type ?? "CUSTOM");
  const [params, setParams] = useState<ScenarioParameters>(initial?.parameters ?? DEFAULT_PARAMETERS);
  const save = useMutation({
    mutationFn: () =>
      initial
        ? api(`/api/scenarios/${initial.id}`, { method: "PATCH", json: { name, description, type, parameters: params } })
        : api("/api/scenarios", { method: "POST", json: { name, description, type, parameters: params } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["scenarios"] });
      onDone();
    },
  });
  return (
    <Card>
      <CardHeader><CardTitle>{initial ? `Edit “${initial.name}”` : "New scenario"}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 md:grid-cols-3">
          <div className="space-y-1 md:col-span-2"><Label htmlFor="sn">Name</Label><Input id="sn" value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="st">Type</Label>
            <NativeSelect id="st" value={type} onChange={(e) => setType(e.target.value)}>{TYPES.map((t) => <option key={t}>{t}</option>)}</NativeSelect>
          </div>
        </div>
        <div className="space-y-1"><Label htmlFor="sd">Description</Label><Textarea id="sd" value={description} onChange={(e) => setDescription(e.target.value)} /></div>
        <div className="grid gap-4 md:grid-cols-2"><ScenarioParametersForm value={params} onChange={setParams} /></div>
        {save.error && <ErrorState error={save.error} />}
        <div className="flex gap-2">
          <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending || name.trim().length < 2}>{save.isPending ? "Saving…" : "Save scenario"}</Button>
          <Button size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
        </div>
      </CardContent>
    </Card>
  );
}

export default function ScenariosPage() {
  const qc = useQueryClient();
  const [selected, setSelected] = useState<string[]>([]);
  const [baseline, setBaseline] = useState<string>("");
  const [editing, setEditing] = useState<ScenarioListItem | "new" | null>(null);

  const scenarios = useQuery({
    queryKey: ["scenarios"],
    queryFn: () => api<ScenarioListItem[]>("/api/scenarios"),
    refetchInterval: (q) => (q.state.data?.some((s) => isActive(s.optimizationRuns[0]?.status)) ? 3000 : false),
  });
  const list = scenarios.data ?? [];
  const defaultBaseline = baseline || list.find((s) => s.type === "BASELINE")?.id || "";
  const compareIds = selected.length ? selected : list.map((s) => s.id);

  const compare = useQuery({
    queryKey: ["compare", compareIds, defaultBaseline, list.map((s) => s.optimizationRuns[0]?.id).join()],
    queryFn: () => api<CompareResult>("/api/scenarios/compare", { method: "POST", json: { scenarioIds: compareIds.slice(0, 8), baselineScenarioId: defaultBaseline || undefined } }),
    enabled: list.length > 0,
  });

  const runOne = useMutation({
    mutationFn: (id: string) => api(`/api/scenarios/${id}/run-optimization`, { method: "POST" }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["scenarios"] }),
  });
  const runSelected = useMutation({
    mutationFn: async () => {
      for (const id of compareIds.slice(0, 8)) await api(`/api/scenarios/${id}/run-optimization`, { method: "POST" });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["scenarios"] }),
  });
  const archive = useMutation({
    mutationFn: (id: string) => api(`/api/scenarios/${id}`, { method: "PATCH", json: { status: "ARCHIVED" } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["scenarios"] }),
  });

  const rows = compare.data?.rows ?? [];
  const withResult = rows.filter((r) => r.hasResult);
  const chartData = useMemo(() => withResult.map((r) => ({ name: r.scenarioName, ...Object.fromEntries(COMPOSITION.map((c) => [c.key, r[c.key] ?? 0])) })), [withResult]);

  return (
    <>
      <PageHeader
        title="Scenario Comparison"
        description="Create, edit, run and compare network scenarios. Comparisons use each scenario's latest feasible optimization run."
        actions={
          <>
            <Button size="sm" variant="outline" onClick={() => runSelected.mutate()} disabled={runSelected.isPending || !list.length}>
              {runSelected.isPending ? <Loader2 className="animate-spin" /> : <Play />} Run {selected.length ? "selected" : "all"}
            </Button>
            <Button size="sm" onClick={() => setEditing("new")}><Plus /> New scenario</Button>
          </>
        }
      />
      <SyntheticBanner />
      {scenarios.error && <ErrorState error={scenarios.error} />}
      {runSelected.error && <ErrorState error={runSelected.error} />}
      {runOne.error && <ErrorState error={runOne.error} />}
      {editing && <div className="mb-4"><ScenarioEditor key={editing === "new" ? "new" : editing.id} initial={editing === "new" ? undefined : editing} onDone={() => setEditing(null)} /></div>}

      <Card className="mb-4">
        <CardHeader><CardTitle>Scenarios</CardTitle><CardDescription>Tick scenarios to compare (none ticked = all, up to 8)</CardDescription></CardHeader>
        <CardContent className="p-0 px-2">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8" /><TableHead>Scenario</TableHead><TableHead>Type</TableHead><TableHead>Latest run</TableHead>
                <TableHead className="text-right">Annual cost</TableHead><TableHead className="text-right">Fulfilment</TableHead><TableHead className="text-right">Runs</TableHead><TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((s) => {
                const r = s.optimizationRuns[0];
                return (
                  <TableRow key={s.id}>
                    <TableCell><Checkbox aria-label={`Select ${s.name}`} checked={selected.includes(s.id)} onChange={(e) => setSelected(e.target.checked ? [...selected, s.id] : selected.filter((x) => x !== s.id))} /></TableCell>
                    <TableCell className="whitespace-normal">
                      <div className="font-medium">{s.name} {s.isExample && <Badge variant="outline" className="ml-1">example</Badge>}</div>
                      {s.description && <div className="max-w-md text-[11px] text-muted-foreground">{s.description}</div>}
                    </TableCell>
                    <TableCell><Badge variant="secondary">{s.type.replace("_", " ")}</Badge></TableCell>
                    <TableCell>{r ? (r.solverStatus ? <SolverStatusBadge status={r.solverStatus} /> : <RunStatusBadge status={r.status} />) : <span className="text-muted-foreground">never run</span>}</TableCell>
                    <TableCell className="text-right">{fmtUsdCompact(r?.totalAnnualCostUsd)}</TableCell>
                    <TableCell className="text-right">{fmtPct(r?.kpis?.fulfillment_pct)}</TableCell>
                    <TableCell className="text-right">{s._count.optimizationRuns}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="ghost" onClick={() => runOne.mutate(s.id)} disabled={isActive(r?.status)} aria-label="Run"><Play /></Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(s)} aria-label="Edit"><Pencil /></Button>
                        <Button size="sm" variant="ghost" asChild><Link href={`/optimization?scenario=${s.id}`}>Studio</Link></Button>
                        <Button size="sm" variant="ghost" onClick={() => archive.mutate(s.id)} aria-label="Archive" title="Archive (runs are kept)"><Archive /></Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <GitCompareArrows className="size-4" />
        <span className="text-sm font-medium">Comparison</span>
        <Label htmlFor="bl" className="ml-4">Baseline</Label>
        <NativeSelect id="bl" className="w-72" value={defaultBaseline} onChange={(e) => setBaseline(e.target.value)}>
          {list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </NativeSelect>
      </div>
      {compare.error && <ErrorState error={compare.error} />}
      {rows.length > 0 && withResult.length === 0 && <EmptyState title="No feasible results yet">Run the scenarios to compare them.</EmptyState>}
      {withResult.length > 0 && (
        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle>Annual logistics cost composition</CardTitle><CardDescription>USD per year, latest feasible run per scenario</CardDescription></CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={Math.max(180, withResult.length * 44)}>
                <BarChart layout="vertical" data={chartData} margin={{ top: 0, right: 16, left: 0, bottom: 0 }} barCategoryGap={10}>
                  <CartesianGrid {...GRID} horizontal={false} vertical />
                  <XAxis type="number" {...AXIS} tickFormatter={mUsd} />
                  <YAxis type="category" dataKey="name" {...AXIS} width={220} />
                  <Tooltip cursor={{ fill: "var(--muted)" }} content={(p) => <ChartTooltip {...p} format={fmtUsd} />} />
                  {COMPOSITION.map((c, i) => (
                    <Bar key={c.key} dataKey={c.key} name={c.label} stackId="a" fill={c.color} stroke="var(--chart-surface)" strokeWidth={2}
                      radius={i === COMPOSITION.length - 1 ? [0, 4, 4, 0] : 0} barSize={20} />
                  ))}
                </BarChart>
              </ResponsiveContainer>
              <Legend items={COMPOSITION.map((c) => ({ label: c.label, color: c.color, shape: "square" }))} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Side-by-side metrics</CardTitle><CardDescription>Operational and service KPIs from the solver</CardDescription></CardHeader>
            <CardContent className="overflow-auto p-0 px-2">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Metric</TableHead>
                    {rows.map((r) => <TableHead key={r.scenarioId} className="text-right whitespace-normal">{r.scenarioName}{r.scenarioId === compare.data?.baselineScenarioId && <Badge variant="outline" className="ml-1">baseline</Badge>}</TableHead>)}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {([
                    ["Solver status", (r: ComparisonRow) => r.solverStatus ?? "no run"],
                    ["Total annual cost", (r: ComparisonRow) => fmtUsd(r.totalAnnualCostUsd)],
                    ["Transport cost", (r: ComparisonRow) => fmtUsd(r.transportCostUsd)],
                    ["Facility cost", (r: ComparisonRow) => fmtUsd(r.facilityCostUsd)],
                    ["Handling", (r: ComparisonRow) => fmtUsd(r.handlingCostUsd)],
                    ["Inventory carrying", (r: ComparisonRow) => fmtUsd(r.inventoryCostUsd)],
                    ["Unmet penalty", (r: ComparisonRow) => fmtUsd(r.unmetPenaltyUsd)],
                    ["Cost per ton", (r: ComparisonRow) => fmtUsd(r.costPerTonUsd)],
                    ["Demand (t/yr)", (r: ComparisonRow) => fmtTons(r.totalDemandTons)],
                    ["Fulfilment", (r: ComparisonRow) => fmtPct(r.fulfillmentPct, 2)],
                    ["Open DCs", (r: ComparisonRow) => fmtNum(r.openWarehouses)],
                    ["Avg DC utilisation", (r: ComparisonRow) => fmtPct(r.avgUtilizationPct)],
                    ["Demand within service radius", (r: ComparisonRow) => fmtPct(r.serviceRadiusPct)],
                    ["Avg outbound miles", (r: ComparisonRow) => fmtNum(r.avgOutboundMiles)],
                    ["Avg transit days", (r: ComparisonRow) => (r.avgTransitDays != null ? r.avgTransitDays.toFixed(2) : "—")],
                    ["Investment (capex)", (r: ComparisonRow) => fmtUsd(r.investmentUsd)],
                  ] as [string, (r: ComparisonRow) => string][]).map(([label, f]) => (
                    <TableRow key={label}>
                      <TableCell className="text-muted-foreground">{label}</TableCell>
                      {rows.map((r) => <TableCell key={r.scenarioId} className="text-right">{f(r)}</TableCell>)}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Financial evaluation vs baseline</CardTitle><CardDescription>Operating savings exclude annualised capex; investment is evaluated separately</CardDescription></CardHeader>
            <CardContent className="overflow-auto p-0 px-2">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Scenario</TableHead><TableHead className="text-right">Δ total cost / yr</TableHead><TableHead className="text-right">Operating savings / yr</TableHead>
                    <TableHead className="text-right">Incremental investment</TableHead><TableHead className="text-right">Payback</TableHead><TableHead className="text-right">NPV</TableHead><TableHead className="text-right">ROI</TableHead><TableHead>Note</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.filter((r) => r.vsBaseline).map((r) => {
                    const v = r.vsBaseline!;
                    return (
                      <TableRow key={r.scenarioId}>
                        <TableCell className="font-medium">{r.scenarioName}</TableCell>
                        <TableCell className="text-right">{v.totalCostDeltaUsd != null ? `${v.totalCostDeltaUsd > 0 ? "+" : ""}${fmtUsdCompact(v.totalCostDeltaUsd)}` : "—"}</TableCell>
                        <TableCell className="text-right">{fmtUsdCompact(v.annualOperatingSavingsUsd)}</TableCell>
                        <TableCell className="text-right">{fmtUsdCompact(v.incrementalInvestmentUsd)}</TableCell>
                        <TableCell className="text-right">{v.paybackYears != null ? `${v.paybackYears.toFixed(1)} yrs` : "—"}</TableCell>
                        <TableCell className="text-right">{fmtUsdCompact(v.npvUsd)}</TableCell>
                        <TableCell className="text-right">{v.roiPct != null ? `${v.roiPct.toFixed(0)}%` : "—"}</TableCell>
                        <TableCell className="whitespace-normal text-[11px] text-muted-foreground">{!v.comparable ? <Badge variant="warning">not comparable</Badge> : null} {v.reason}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
          <Explain>
            <p>Annual operating savings = baseline (total − annualised capex) − scenario (total − annualised capex). Incremental investment = scenario capex − baseline capex.</p>
            <p>Payback = investment ÷ annual savings. NPV discounts the savings over the scenario&apos;s analysis horizon at its discount rate. ROI = (savings × horizon − investment) ÷ investment (undiscounted).</p>
            <p>Financials are only shown when both runs are feasible and serve the same demand (±1%) — e.g. a demand-growth scenario is not like-for-like with the baseline, so its cost increase is reported but not turned into a “savings” figure.</p>
          </Explain>
        </div>
      )}
    </>
  );
}
