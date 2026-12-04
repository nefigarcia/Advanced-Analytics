"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Crosshair, Radar } from "lucide-react";
import { ErrorState, Explain, Legend, PageHeader, SolverStatusBadge, SyntheticBadge, SyntheticBanner } from "@/components/common";
import type { Layers, Selection } from "@/components/network-map";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox, Input, Label, NativeSelect } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/client";
import type { NetworkData, RunListItem } from "@/lib/types";
import { fmtNum, fmtPct, fmtTons, fmtUsd, fmtUsdCompact } from "@/lib/utils";
import type { GeospatialResponse } from "@/lib/validations/compute";

const NetworkMap = dynamic(() => import("@/components/network-map").then((m) => m.NetworkMap), {
  ssr: false,
  loading: () => <Skeleton className="h-[560px] w-full" />,
});

const LAYER_LABELS: [keyof Layers, string][] = [
  ["plants", "Plants"],
  ["existing", "Existing DCs"],
  ["candidates", "Candidate DCs"],
  ["customers", "Demand regions"],
  ["outbound", "Outbound lanes"],
  ["inbound", "Inbound lanes"],
];

export default function NetworkPage() {
  const [runId, setRunId] = useState<string>("");
  const [region, setRegion] = useState<string>("");
  const [layers, setLayers] = useState<Layers>({ plants: true, existing: true, candidates: true, customers: true, outbound: true, inbound: false });
  const [selection, setSelection] = useState<Selection>(null);
  const [k, setK] = useState(3);
  const [radius, setRadius] = useState(500);

  const runs = useQuery({
    queryKey: ["optimization-runs"],
    queryFn: () => api<RunListItem[]>("/api/optimization-runs?limit=100"),
  });
  const feasibleRuns = (runs.data ?? []).filter((r) => r.status === "SUCCEEDED" && (r.solverStatus === "OPTIMAL" || r.solverStatus === "FEASIBLE"));
  const net = useQuery({
    queryKey: ["network", runId],
    queryFn: () => api<NetworkData>(`/api/network${runId ? `?runId=${runId}` : ""}`),
  });

  const gravity = useMutation({
    mutationFn: () => api<GeospatialResponse>("/api/geospatial", { method: "POST", json: { operation: "center_of_gravity", centers: k } }),
  });
  const coverage = useMutation({
    mutationFn: () => api<GeospatialResponse>("/api/geospatial", { method: "POST", json: { operation: "coverage", serviceRadiusMiles: radius } }),
  });

  const regions = useMemo(() => [...new Set((net.data?.customers ?? []).map((c) => c.region))].sort(), [net.data]);
  const customers = useMemo(
    () => (net.data?.customers ?? []).filter((c) => !region || c.region === region),
    [net.data, region],
  );
  const lanes = useMemo(() => {
    const keep = new Set(customers.map((c) => c.code));
    return (net.data?.lanes ?? []).filter((l) => l.leg === "INBOUND" || keep.has(l.destination));
  }, [net.data, customers]);

  const selFacility = selection?.kind === "facility" ? net.data?.facilities.find((f) => f.code === selection.code) : null;
  const selCustomer = selection?.kind === "customer" ? net.data?.customers.find((c) => c.code === selection.code) : null;

  return (
    <>
      <PageHeader
        title="Network Explorer"
        description="Plants, distribution centers, candidate sites and demand regions. Overlay any optimization run to see open sites, allocations and utilisation."
      />
      <SyntheticBanner />
      {net.error && <ErrorState error={net.error} />}
      <div className="grid gap-4 xl:grid-cols-[230px_1fr_300px]">
        <Card>
          <CardHeader><CardTitle>Filters</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="run">Optimization overlay</Label>
              <NativeSelect id="run" value={runId} onChange={(e) => setRunId(e.target.value)}>
                <option value="">None — master data only</option>
                {feasibleRuns.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.scenario.name} · {fmtUsdCompact(r.totalAnnualCostUsd)} · {new Date(r.createdAt).toLocaleDateString()}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="region">Demand region</Label>
              <NativeSelect id="region" value={region} onChange={(e) => setRegion(e.target.value)}>
                <option value="">All regions</option>
                {regions.map((r) => <option key={r}>{r}</option>)}
              </NativeSelect>
            </div>
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-xs font-medium text-muted-foreground">Layers</legend>
              {LAYER_LABELS.map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={layers[key]} onChange={(e) => setLayers({ ...layers, [key]: e.target.checked })} />
                  {label}
                </label>
              ))}
            </fieldset>
            <Legend
              items={[
                { label: "Plant", color: "var(--series-7)" },
                { label: "Existing DC", color: "var(--series-1)" },
                { label: "Candidate (open in run)", color: "var(--series-2)" },
                { label: "Demand region (size = tons)", color: "var(--series-3)" },
                { label: "Closed in run", color: "var(--chart-muted)" },
              ]}
            />
            <p className="text-[11px] text-muted-foreground">Hollow orange ring = candidate not opened. Line width ∝ annual tons.</p>
          </CardContent>
        </Card>

        <div className="min-w-0 space-y-2">
          {net.data?.run && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-medium">{net.data.run.scenarioName}</span>
              <SolverStatusBadge status={net.data.run.solverStatus} />
              <span className="text-muted-foreground">Total {fmtUsd(net.data.run.totalAnnualCostUsd)}/yr · {net.data.lanes.filter((l) => l.leg === "OUTBOUND").length} outbound lanes</span>
            </div>
          )}
          {net.data ? (
            <NetworkMap facilities={net.data.facilities} customers={customers} lanes={lanes} layers={layers} onSelect={setSelection} />
          ) : (
            <Skeleton className="h-[560px] w-full" />
          )}
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
            <CardDescription>Click a site or demand region on the map</CardDescription>
          </CardHeader>
          <CardContent className="text-sm">
            {!selection && <p className="text-xs text-muted-foreground">Nothing selected.</p>}
            {selFacility && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-medium">{selFacility.name}</div>
                  <SyntheticBadge provenance={selFacility.provenance} />
                </div>
                <dl className="grid grid-cols-2 gap-y-1 text-xs">
                  <dt className="text-muted-foreground">Code</dt><dd>{selFacility.code}</dd>
                  <dt className="text-muted-foreground">Location</dt><dd>{selFacility.city}, {selFacility.state}</dd>
                  <dt className="text-muted-foreground">Type / status</dt><dd>{selFacility.type === "PLANT" ? "Plant" : "DC"} · {selFacility.status.toLowerCase()}</dd>
                  <dt className="text-muted-foreground">Capacity</dt><dd className="tabular">{fmtTons(selFacility.capacityTons)}/yr</dd>
                  {selFacility.fixedAnnualCostUsd != null && selFacility.type !== "PLANT" && (<><dt className="text-muted-foreground">Fixed cost</dt><dd className="tabular">{fmtUsd(selFacility.fixedAnnualCostUsd)}/yr</dd></>)}
                  {selFacility.result && (
                    <>
                      <dt className="text-muted-foreground">In run</dt><dd>{selFacility.result.isOpen ? (selFacility.result.newlyOpened ? "Opened (new)" : "Open") : selFacility.result.closed ? "Closed" : "Not opened"}</dd>
                      <dt className="text-muted-foreground">Throughput</dt><dd className="tabular">{fmtTons(selFacility.result.throughputTons)}</dd>
                      <dt className="text-muted-foreground">Utilisation</dt><dd className="tabular">{fmtPct(selFacility.result.utilizationPct)}</dd>
                      <dt className="text-muted-foreground">Regions served</dt><dd className="tabular">{selFacility.result.customersServed}</dd>
                    </>
                  )}
                </dl>
                {net.data?.run && (
                  <div className="text-xs">
                    <div className="mb-1 font-medium">Allocated lanes</div>
                    <ul className="max-h-48 space-y-0.5 overflow-auto">
                      {net.data.lanes.filter((l) => l.origin === selFacility.code || l.destination === selFacility.code).sort((a, b) => b.tons - a.tons).map((l) => (
                        <li key={`${l.leg}${l.origin}${l.destination}`} className="flex justify-between gap-2 tabular">
                          <span>{l.origin} → {l.destination}</span><span>{fmtTons(l.tons)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
            {selCustomer && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-medium">{selCustomer.name}</div>
                  <SyntheticBadge provenance={selCustomer.provenance} />
                </div>
                <dl className="grid grid-cols-2 gap-y-1 text-xs">
                  <dt className="text-muted-foreground">Code</dt><dd>{selCustomer.code}</dd>
                  <dt className="text-muted-foreground">Region</dt><dd>{selCustomer.region}</dd>
                  <dt className="text-muted-foreground">Demand (12 mo)</dt><dd className="tabular">{fmtTons(selCustomer.demandLast12mTons)}</dd>
                </dl>
                {net.data?.run && (
                  <div className="text-xs">
                    <div className="mb-1 font-medium">Supplied by</div>
                    {net.data.lanes.filter((l) => l.destination === selCustomer.code).map((l) => (
                      <div key={l.origin} className="flex justify-between tabular"><span>{l.origin} · {fmtNum(l.miles)} mi</span><span>{fmtTons(l.tons)}</span></div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5"><Crosshair className="size-4" /> Demand centre of gravity</CardTitle>
            <CardDescription>Weighted k-median of trailing-12-month demand (Python geospatial service)</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-end gap-2">
              <div className="w-24 space-y-1"><Label htmlFor="k">Centres (k)</Label><Input id="k" type="number" min={1} max={10} value={k} onChange={(e) => setK(Number(e.target.value))} /></div>
              <Button size="sm" onClick={() => gravity.mutate()} disabled={gravity.isPending}>{gravity.isPending ? "Computing…" : "Compute"}</Button>
            </div>
            {gravity.error && <ErrorState error={gravity.error} />}
            {gravity.data?.centers && (
              <Table>
                <TableHeader><TableRow><TableHead>#</TableHead><TableHead>Lat, Lon</TableHead><TableHead className="text-right">Demand</TableHead><TableHead className="text-right">Avg miles</TableHead><TableHead>Nearest DC site</TableHead></TableRow></TableHeader>
                <TableBody>
                  {gravity.data.centers.map((c) => (
                    <TableRow key={c.index}>
                      <TableCell>{c.index + 1}</TableCell>
                      <TableCell>{c.latitude.toFixed(2)}, {c.longitude.toFixed(2)}</TableCell>
                      <TableCell className="text-right">{fmtTons(c.assigned_weight)}</TableCell>
                      <TableCell className="text-right">{fmtNum(c.weighted_avg_miles)}</TableCell>
                      <TableCell>{c.nearest_origin_code} ({fmtNum(c.nearest_origin_miles)} mi)</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5"><Radar className="size-4" /> Service coverage — existing DCs</CardTitle>
            <CardDescription>Share of demand within a road-mile radius (great-circle × 1.17 circuity)</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-end gap-2">
              <div className="w-28 space-y-1"><Label htmlFor="radius">Radius (mi)</Label><Input id="radius" type="number" min={50} max={3000} step={50} value={radius} onChange={(e) => setRadius(Number(e.target.value))} /></div>
              <Button size="sm" onClick={() => coverage.mutate()} disabled={coverage.isPending}>{coverage.isPending ? "Computing…" : "Compute"}</Button>
              {coverage.data?.network_coverage_pct != null && (
                <div className="ml-auto text-right"><div className="text-2xl font-semibold">{fmtPct(coverage.data.network_coverage_pct)}</div><div className="text-xs text-muted-foreground">of demand covered</div></div>
              )}
            </div>
            {coverage.error && <ErrorState error={coverage.error} />}
            {coverage.data?.coverage && (
              <Table>
                <TableHeader><TableRow><TableHead>DC</TableHead><TableHead className="text-right">Demand within radius</TableHead><TableHead className="text-right">Share</TableHead><TableHead className="text-right">Regions</TableHead></TableRow></TableHeader>
                <TableBody>
                  {coverage.data.coverage.map((c) => (
                    <TableRow key={c.origin_code}>
                      <TableCell>{c.origin_code}</TableCell>
                      <TableCell className="text-right">{fmtTons(c.covered_weight)}</TableCell>
                      <TableCell className="text-right">{fmtPct(c.covered_pct)}</TableCell>
                      <TableCell className="text-right">{c.covered_codes.length}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
      <div className="mt-4">
        <Explain>
          <p>Distances are great-circle miles multiplied by a circuity factor (default 1.17) to approximate road miles; measured lane distances override this when present in Transportation Lanes.</p>
          <p>Centre of gravity uses weighted k-median clustering (Weiszfeld iterations) on demand-region coordinates, weighted by trailing-12-month tons. It is a screening tool — site decisions come from the Optimization Studio MILP.</p>
        </Explain>
      </div>
    </>
  );
}
