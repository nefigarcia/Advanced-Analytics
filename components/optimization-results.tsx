"use client";

import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Download } from "lucide-react";
import { AXIS, BAR_RADIUS_H, ChartTooltip, GRID, mUsd } from "@/components/charts";
import { EmptyState, ErrorState, Explain, RunStatusBadge, SolverStatusBadge, StatTile, Warnings } from "@/components/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, NativeSelect } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { OptimizationRunDetail } from "@/lib/types";
import { fmtDateTime, fmtDuration, fmtNum, fmtPct, fmtTons, fmtUsd, fmtUsdCompact } from "@/lib/utils";

export function OptimizationResults({ run }: { run: OptimizationRunDetail }) {
  const [leg, setLeg] = useState<"OUTBOUND" | "INBOUND">("OUTBOUND");
  const [filter, setFilter] = useState("");
  const allocations = useMemo(
    () =>
      run.allocations.filter(
        (a) => a.legType === leg && (!filter || `${a.originCode} ${a.destinationCode} ${a.productSku}`.toLowerCase().includes(filter.toLowerCase())),
      ),
    [run.allocations, leg, filter],
  );

  if (run.status === "FAILED" || run.status === "TIMED_OUT") {
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2"><RunStatusBadge status={run.status} /></div>
        <ErrorState error={run.errorMessage ?? "Run failed"} hint="Check that the compute service is running (`docker compose up`) and reachable at PYTHON_API_URL." />
        <Warnings items={run.warnings} />
      </div>
    );
  }
  if (run.status !== "SUCCEEDED") return null;

  const b = run.costBreakdown;
  const k = run.kpis;
  const ms = k?.model_stats;
  const facilities = (run.facilityResults ?? []).slice().sort((x, y) => Number(y.is_open) - Number(x.is_open) || y.throughput_tons - x.throughput_tons);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            Solver result <SolverStatusBadge status={run.solverStatus} gap={run.relativeGap} />
          </CardTitle>
          <CardDescription>
            {run.solverName} MILP · solved in {fmtDuration(run.solveTimeMs)} · completed {fmtDateTime(run.completedAt)} · demand basis: {run.parameterSnapshot?.demandBasis?.description}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs sm:grid-cols-4">
          <div><span className="text-muted-foreground">Objective</span><div className="tabular font-medium">{fmtUsd(run.objectiveValueUsd)}</div></div>
          <div><span className="text-muted-foreground">Best bound</span><div className="tabular font-medium">{fmtUsd(run.bestBoundUsd)}</div></div>
          <div><span className="text-muted-foreground">Relative gap</span><div className="tabular font-medium">{run.relativeGap != null ? `${(run.relativeGap * 100).toFixed(4)}%` : "—"}</div></div>
          <div><span className="text-muted-foreground">Proven optimal</span><div className="font-medium">{run.isOptimal ? "Yes (within gap tolerance)" : "No"}</div></div>
          {ms && (
            <>
              <div><span className="text-muted-foreground">Variables</span><div className="tabular">{fmtNum(ms.variables)} ({ms.binary_variables} binary)</div></div>
              <div><span className="text-muted-foreground">Constraints</span><div className="tabular">{fmtNum(ms.constraints)}</div></div>
              <div><span className="text-muted-foreground">Arcs (out / in)</span><div className="tabular">{fmtNum(ms.outbound_arcs)} / {fmtNum(ms.inbound_arcs)}</div></div>
            </>
          )}
          <div><span className="text-muted-foreground">Input hash</span><div className="font-mono text-[10px]">{run.inputHash.slice(0, 16)}…</div></div>
        </CardContent>
      </Card>

      <Warnings items={run.warnings} />

      {!b || !k ? (
        <EmptyState title={`No solution (${run.solverStatus})`}>The model has no feasible solution under these constraints. Allow unmet demand or relax capacity, budget or service constraints.</EmptyState>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-6">
            <StatTile label="Total annual cost" value={fmtUsdCompact(b.total_usd)} sub={`${fmtUsd(k.logistics_cost_per_ton_usd)} per ton served`} />
            <StatTile label="Transport" value={fmtUsdCompact(b.inbound_transport_usd + b.outbound_transport_usd)} sub={`${fmtNum(k.weighted_avg_outbound_miles)} avg outbound mi`} />
            <StatTile label="Open DCs" value={k.open_warehouses} sub={`${k.new_warehouses_opened} new · ${k.existing_warehouses_closed} closed`} />
            <StatTile label="Investment" value={fmtUsdCompact(k.investment_usd)} sub="One-time capex of new sites" />
            <StatTile label="Fulfilment" value={fmtPct(k.fulfillment_pct)} sub={k.unmet_tons > 0 ? `${fmtTons(k.unmet_tons)} unmet` : "All demand served"} tone={k.unmet_tons > 0 ? "critical" : undefined} />
            <StatTile label="Within service radius" value={fmtPct(k.demand_within_service_radius_pct)} sub={`${k.weighted_avg_transit_days.toFixed(2)} avg transit days`} />
          </div>

          <div className="grid gap-4 lg:grid-cols-5">
            <Card className="lg:col-span-2">
              <CardHeader><CardTitle>Cost breakdown</CardTitle><CardDescription>USD per year</CardDescription></CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={230}>
                  <BarChart
                    layout="vertical"
                    margin={{ top: 0, right: 12, left: 0, bottom: 0 }}
                    data={[
                      { label: "Outbound freight", v: b.outbound_transport_usd },
                      { label: "Inbound freight", v: b.inbound_transport_usd },
                      { label: "Facility fixed", v: b.fixed_facility_usd },
                      { label: "Handling", v: b.handling_usd },
                      { label: "Inventory carrying", v: b.inventory_carrying_usd },
                      { label: "Capex (annualised)", v: b.annualized_capex_usd },
                      { label: "Closing (annualised)", v: b.annualized_closing_usd },
                      { label: "Unmet penalty", v: b.unmet_demand_penalty_usd },
                    ].filter((x) => x.v > 0)}
                  >
                    <CartesianGrid {...GRID} horizontal={false} vertical />
                    <XAxis type="number" {...AXIS} tickFormatter={mUsd} />
                    <YAxis type="category" dataKey="label" {...AXIS} width={120} />
                    <Tooltip cursor={{ fill: "var(--muted)" }} content={(p) => <ChartTooltip {...p} format={fmtUsd} />} />
                    <Bar dataKey="v" name="USD / yr" fill="var(--series-1)" radius={BAR_RADIUS_H} barSize={14} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
            <Card className="lg:col-span-3">
              <CardHeader><CardTitle>Facility decisions</CardTitle><CardDescription>Throughput, utilisation and cost by site</CardDescription></CardHeader>
              <CardContent className="max-h-[260px] overflow-auto p-0 px-2">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Site</TableHead><TableHead>Decision</TableHead><TableHead className="text-right">Throughput</TableHead>
                      <TableHead className="text-right">Util.</TableHead><TableHead className="text-right">Regions</TableHead>
                      <TableHead className="text-right">Fixed + capex</TableHead><TableHead className="text-right">Outbound</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {facilities.map((f) => (
                      <TableRow key={f.code} className={f.is_open ? "" : "text-muted-foreground"}>
                        <TableCell className="font-medium">{f.code}</TableCell>
                        <TableCell>
                          {f.newly_opened ? <Badge variant="good">Open (new)</Badge> : f.closed ? <Badge variant="critical">Closed</Badge> : f.is_open ? <Badge variant="secondary">Open</Badge> : <Badge variant="outline">Not opened</Badge>}
                        </TableCell>
                        <TableCell className="text-right">{fmtTons(f.throughput_tons)}</TableCell>
                        <TableCell className="text-right">{f.is_open ? fmtPct(f.utilization_pct) : "—"}</TableCell>
                        <TableCell className="text-right">{f.customers_served}</TableCell>
                        <TableCell className="text-right">{fmtUsdCompact(f.fixed_cost_usd + f.annualized_capex_usd)}</TableCell>
                        <TableCell className="text-right">{fmtUsdCompact(f.outbound_transport_cost_usd)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>Shipment allocations</CardTitle>
                <CardDescription>{run.allocations.length} solver flow variables with positive value (tons/yr)</CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Tabs value={leg} onValueChange={(v) => setLeg(v as "OUTBOUND" | "INBOUND")}>
                  <TabsList><TabsTrigger value="OUTBOUND">Outbound</TabsTrigger><TabsTrigger value="INBOUND">Inbound</TabsTrigger></TabsList>
                </Tabs>
                <Input placeholder="Filter code / SKU" value={filter} onChange={(e) => setFilter(e.target.value)} className="h-8 w-40" />
                <Button asChild variant="outline" size="sm"><a href={`/api/optimization-runs/${run.id}/export?type=allocations`}><Download /> Allocations CSV</a></Button>
                <Button asChild variant="outline" size="sm"><a href={`/api/optimization-runs/${run.id}/export?type=facilities`}><Download /> Facilities CSV</a></Button>
              </div>
            </CardHeader>
            <CardContent className="max-h-[360px] overflow-auto p-0 px-2">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Origin</TableHead><TableHead>Destination</TableHead><TableHead>SKU</TableHead>
                    <TableHead className="text-right">Tons / yr</TableHead><TableHead className="text-right">Miles</TableHead>
                    <TableHead className="text-right">Transit days</TableHead><TableHead className="text-right">Freight USD</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {allocations.slice(0, 500).map((a) => (
                    <TableRow key={a.id}>
                      <TableCell>{a.originCode}</TableCell><TableCell>{a.destinationCode}</TableCell><TableCell>{a.productSku}</TableCell>
                      <TableCell className="text-right">{fmtNum(a.quantityTons)}</TableCell>
                      <TableCell className="text-right">{fmtNum(a.distanceMiles)}</TableCell>
                      <TableCell className="text-right">{a.transitDays.toFixed(1)}</TableCell>
                      <TableCell className="text-right">{fmtUsd(a.transportCostUsd)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {allocations.length > 500 && <p className="p-2 text-xs text-muted-foreground">Showing 500 of {allocations.length}; export CSV for all.</p>}
            </CardContent>
          </Card>

          {run.unmetDemand && run.unmetDemand.length > 0 && (
            <Card>
              <CardHeader><CardTitle>Unmet demand</CardTitle><CardDescription>Demand the optimal plan leaves unserved (penalised)</CardDescription></CardHeader>
              <CardContent className="flex flex-wrap gap-2 text-xs">
                {run.unmetDemand.map((u) => (
                  <Badge key={`${u.customer_code}${u.sku}`} variant="critical">{u.customer_code} · {u.sku} · {fmtTons(u.tons)}</Badge>
                ))}
              </CardContent>
            </Card>
          )}
        </>
      )}

      <Explain>
        <p><strong>Model.</strong> Two-echelon, multi-product capacitated facility location solved as a mixed-integer linear program with Google OR-Tools (SCIP). Binary variables decide which DCs are open; continuous variables carry tons on plant→DC and DC→region lanes.</p>
        <p><strong>Objective.</strong> Minimise annual fixed DC cost + capex ÷ amortisation years + closing cost ÷ amortisation years + inbound and outbound freight (rate × road miles × (1 + fuel surcharge) + per-ton fixed, × freight multiplier) + handling + inventory carrying (carrying rate × product value × days of cover ÷ 365) + unmet-demand penalty.</p>
        <p><strong>Constraints.</strong> Demand satisfaction per region × SKU; flow conservation per DC × SKU; DC throughput and storage capacity (throughput × days of cover ÷ 365 ≤ storage); plant production limits; product compatibility; lane restrictions and maximum lane length; must-remain-open sites; max new DCs; capital budget; minimum share of demand within the service radius.</p>
        <p><strong>Optimality.</strong> “OPTIMAL” means the solver proved the solution is within the relative MIP gap shown of the best bound; “FEASIBLE” means the time limit stopped the search first. Results are persisted with the exact input snapshot (hash shown) for reproducibility.</p>
      </Explain>
    </div>
  );
}
