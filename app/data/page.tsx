"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { FileSearch, Pencil, RefreshCw } from "lucide-react";
import { AXIS, ChartTooltip, GRID, kTons, shortMonth } from "@/components/charts";
import { ErrorState, Legend, PageHeader, SyntheticBadge, SyntheticBanner } from "@/components/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox, Input, Label, Textarea } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/lib/client";
import { fmtDateTime, fmtTons, fmtUsd, SERIES } from "@/lib/utils";

type Facility = {
  code: string; name: string; type: string; status: string; city: string; state: string; provenance: string; mustRemainOpen: boolean;
  isDistribution: boolean; products: string[]; inventoryTons: number;
  cost: { fixedAnnualCostUsd: number; handlingCostPerTonUsd: number; openingCapexUsd: number; closingCostUsd: number; effectiveFrom: string } | null;
  capacity: { throughputTonsPerYear: number; storageTons: number | null; dockDoors: number | null; effectiveFrom: string } | null;
};
type Customer = { code: string; name: string; region: string; city: string; state: string; latitude: number; longitude: number; provenance: string; demandLast12mTons: number };
type Product = { sku: string; name: string; family: string; unitValueUsdPerTon: number; tonsPerPallet: number; provenance: string };
type DataSources = {
  readiness: { ready: boolean; problems: string[] };
  sources: { id: string; name: string; enabled: boolean; spaceId: string | null; assetName: string | null; targetEntity: string; fieldMappings: unknown; metadataCache: unknown; lastInspectedAt: string | null; lastSyncAt: string | null; lastSyncStatus: string | null; lastSyncMessage: string | null; pageSize: number }[];
};

function FacilityEditor({ f, onDone }: { f: Facility; onDone: () => void }) {
  const qc = useQueryClient();
  const [cost, setCost] = useState(f.cost ?? { fixedAnnualCostUsd: 0, handlingCostPerTonUsd: 0, openingCapexUsd: 0, closingCostUsd: 0, effectiveFrom: "" });
  const [cap, setCap] = useState({ throughputTonsPerYear: f.capacity?.throughputTonsPerYear ?? 0, storageTons: f.capacity?.storageTons ?? null });
  const [mro, setMro] = useState(f.mustRemainOpen);
  const save = useMutation({
    mutationFn: () => api(`/api/facilities/${f.code}`, {
      method: "PATCH",
      json: {
        mustRemainOpen: mro,
        cost: { fixedAnnualCostUsd: cost.fixedAnnualCostUsd, handlingCostPerTonUsd: cost.handlingCostPerTonUsd, openingCapexUsd: cost.openingCapexUsd, closingCostUsd: cost.closingCostUsd },
        capacity: cap,
      },
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["facilities"] }); onDone(); },
  });
  const num = (label: string, v: number | null, set: (n: number) => void) => (
    <div className="space-y-1"><Label>{label}</Label><Input type="number" value={v ?? ""} onChange={(e) => set(Number(e.target.value))} /></div>
  );
  return (
    <Card className="mb-3 border-primary/40">
      <CardHeader><CardTitle>Edit {f.code} — {f.name}</CardTitle><CardDescription>Saved as a new record effective today; earlier values and past runs are preserved.</CardDescription></CardHeader>
      <CardContent className="grid gap-3 md:grid-cols-4">
        {num("Fixed cost (USD/yr)", cost.fixedAnnualCostUsd, (n) => setCost({ ...cost, fixedAnnualCostUsd: n }))}
        {num("Handling (USD/t)", cost.handlingCostPerTonUsd, (n) => setCost({ ...cost, handlingCostPerTonUsd: n }))}
        {num("Opening capex (USD)", cost.openingCapexUsd, (n) => setCost({ ...cost, openingCapexUsd: n }))}
        {num("Closing cost (USD)", cost.closingCostUsd, (n) => setCost({ ...cost, closingCostUsd: n }))}
        {num("Throughput (t/yr)", cap.throughputTonsPerYear, (n) => setCap({ ...cap, throughputTonsPerYear: n }))}
        {num("Storage (t)", cap.storageTons, (n) => setCap({ ...cap, storageTons: n }))}
        <label className="flex items-center gap-2 self-end text-xs"><Checkbox checked={mro} onChange={(e) => setMro(e.target.checked)} /> Must remain open</label>
        <div className="flex items-end gap-2">
          <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending}>{save.isPending ? "Saving…" : "Save"}</Button>
          <Button size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
        </div>
        {save.error && <div className="md:col-span-4"><ErrorState error={save.error} /></div>}
      </CardContent>
    </Card>
  );
}

function DataSourcesPanel() {
  const qc = useQueryClient();
  const ds = useQuery({ queryKey: ["data-sources"], queryFn: () => api<DataSources>("/api/data-sources") });
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api(`/api/data-sources/${id}`, { method: "PATCH", json: body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["data-sources"] }),
  });
  const inspect = useMutation({
    mutationFn: (id: string) => api<Record<string, unknown>>(`/api/data-sources/${id}/inspect`, { method: "POST" }),
    onSuccess: (r) => { setResult(r); qc.invalidateQueries({ queryKey: ["data-sources"] }); },
  });
  const sync = useMutation({
    mutationFn: ({ id, dryRun }: { id: string; dryRun: boolean }) => api<Record<string, unknown>>(`/api/data-sources/${id}/sync`, { method: "POST", json: { dryRun } }),
    onSuccess: (r) => { setResult(r); qc.invalidateQueries({ queryKey: ["data-sources"] }); },
  });
  if (ds.isLoading) return <Skeleton className="h-40" />;
  if (ds.error) return <ErrorState error={ds.error} />;
  const d = ds.data!;
  return (
    <div className="space-y-3">
      <div className={`rounded-md border px-3 py-2 text-xs ${d.readiness.ready ? "border-good/40 bg-good/5" : "border-warning/50 bg-warning/10"}`}>
        <div className="font-medium">SAP Datasphere integration: {d.readiness.ready ? "configured" : "disabled"}</div>
        {!d.readiness.ready && <ul className="mt-1 list-disc pl-5 text-muted-foreground">{d.readiness.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        <p className="mt-1 text-muted-foreground">Uses the Datasphere OData consumption API server-side. The existing Power BI connector (SapDataWarehouseCloudConnector.Contents) is not used or modified. Inspect $metadata, then define explicit field mappings before syncing. Sync defaults to a dry run.</p>
      </div>
      {[patch.error, inspect.error, sync.error].filter(Boolean).map((e, i) => <ErrorState key={i} error={e} />)}
      <Table>
        <TableHeader><TableRow><TableHead>Model</TableHead><TableHead>Target</TableHead><TableHead>Enabled</TableHead><TableHead>Space</TableHead><TableHead>Metadata</TableHead><TableHead>Last sync</TableHead><TableHead /></TableRow></TableHeader>
        <TableBody>
          {d.sources.map((s) => (
            <TableRow key={s.id}>
              <TableCell className="font-mono text-[11px]">{s.name}</TableCell>
              <TableCell><Badge variant="secondary">{s.targetEntity}</Badge></TableCell>
              <TableCell><Checkbox checked={s.enabled} onChange={(e) => patch.mutate({ id: s.id, body: { enabled: e.target.checked } })} aria-label="Enabled" /></TableCell>
              <TableCell>
                <Input className="h-7 w-32" defaultValue={s.spaceId ?? ""} placeholder="env default" onBlur={(e) => e.target.value !== (s.spaceId ?? "") && patch.mutate({ id: s.id, body: { spaceId: e.target.value || null } })} />
              </TableCell>
              <TableCell>{s.lastInspectedAt ? fmtDateTime(s.lastInspectedAt) : <span className="text-muted-foreground">not inspected</span>}</TableCell>
              <TableCell className="whitespace-normal text-[11px] text-muted-foreground">{s.lastSyncStatus && <Badge variant="outline" className="mr-1">{s.lastSyncStatus}</Badge>}{s.lastSyncMessage}</TableCell>
              <TableCell>
                <div className="flex gap-1">
                  <Button size="sm" variant="outline" disabled={!d.readiness.ready || inspect.isPending} onClick={() => inspect.mutate(s.id)}><FileSearch /> Inspect</Button>
                  <Button size="sm" variant="outline" disabled={!d.readiness.ready || !s.enabled || sync.isPending} onClick={() => sync.mutate({ id: s.id, dryRun: true })}><RefreshCw /> Dry run</Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Card>
        <CardHeader><CardTitle>Field mapping (DEMAND)</CardTitle><CardDescription>JSON validated against the inspected $metadata on sync. Example shape shown as placeholder — field names must come from metadata.</CardDescription></CardHeader>
        <CardContent className="space-y-2">
          {d.sources.filter((s) => s.targetEntity === "DEMAND").map((s) => (
            <div key={s.id} className="space-y-1">
              <Label className="font-mono">{s.name}</Label>
              <Textarea
                className="min-h-28 font-mono text-[11px]"
                defaultValue={s.fieldMappings ? JSON.stringify(s.fieldMappings, null, 2) : ""}
                placeholder={JSON.stringify({ entitySet: "<from $metadata>", fields: { customerCode: "<field>", sku: "<field>", period: "<field>", quantity: "<field>", unit: "<field>" }, unitFactors: { TO: 1.10231, KG: 0.00110231 }, customerCodeMap: {}, skuMap: {} }, null, 2)}
                onChange={(e) => setMapping({ ...mapping, [s.id]: e.target.value })}
              />
              <Button size="sm" variant="outline" disabled={!mapping[s.id]} onClick={() => {
                try { patch.mutate({ id: s.id, body: { fieldMappings: JSON.parse(mapping[s.id]) } }); } catch { alert("Mapping is not valid JSON"); }
              }}>Save mapping</Button>
            </div>
          ))}
        </CardContent>
      </Card>
      {result && <pre className="max-h-80 overflow-auto rounded-md border bg-muted/40 p-3 text-[11px]">{JSON.stringify(result, null, 2)}</pre>}
    </div>
  );
}

export default function DataPage() {
  const [editing, setEditing] = useState<Facility | null>(null);
  const facilities = useQuery({ queryKey: ["facilities"], queryFn: () => api<Facility[]>("/api/facilities") });
  const customers = useQuery({ queryKey: ["customers"], queryFn: () => api<Customer[]>("/api/customers") });
  const products = useQuery({ queryKey: ["products"], queryFn: () => api<Product[]>("/api/products") });
  const demand = useQuery({ queryKey: ["demand", "month_product"], queryFn: () => api<{ keys: string[]; rows: Record<string, number | string>[] }>("/api/demand?groupBy=month_product") });

  return (
    <>
      <PageHeader title="Data Management" description="Master data, costs, capacities and demand history persisted in Prisma Postgres, plus SAP Datasphere ingestion configuration." />
      <SyntheticBanner />
      <Tabs defaultValue="facilities">
        <TabsList>
          <TabsTrigger value="facilities">Facilities</TabsTrigger>
          <TabsTrigger value="customers">Demand regions</TabsTrigger>
          <TabsTrigger value="products">Products</TabsTrigger>
          <TabsTrigger value="demand">Demand history</TabsTrigger>
          <TabsTrigger value="sources">Data sources</TabsTrigger>
        </TabsList>

        <TabsContent value="facilities">
          {editing && <FacilityEditor key={editing.code} f={editing} onDone={() => setEditing(null)} />}
          {facilities.error && <ErrorState error={facilities.error} />}
          <Card><CardContent className="p-0 px-2">
            <Table>
              <TableHeader><TableRow>
                <TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Type</TableHead><TableHead>Status</TableHead><TableHead>Location</TableHead>
                <TableHead className="text-right">Throughput t/yr</TableHead><TableHead className="text-right">Fixed USD/yr</TableHead><TableHead className="text-right">Handling USD/t</TableHead>
                <TableHead className="text-right">Capex USD</TableHead><TableHead>Products</TableHead><TableHead>Source</TableHead><TableHead />
              </TableRow></TableHeader>
              <TableBody>
                {(facilities.data ?? []).map((f) => (
                  <TableRow key={f.code}>
                    <TableCell className="font-medium">{f.code}</TableCell><TableCell>{f.name}</TableCell>
                    <TableCell>{f.type === "PLANT" ? "Plant" : "DC"}</TableCell>
                    <TableCell>{f.status.toLowerCase()}{f.mustRemainOpen && f.isDistribution && <Badge variant="outline" className="ml-1">must stay open</Badge>}</TableCell>
                    <TableCell>{f.city}, {f.state}</TableCell>
                    <TableCell className="text-right">{fmtTons(f.capacity?.throughputTonsPerYear)}</TableCell>
                    <TableCell className="text-right">{f.isDistribution ? fmtUsd(f.cost?.fixedAnnualCostUsd) : "—"}</TableCell>
                    <TableCell className="text-right">{f.isDistribution ? f.cost?.handlingCostPerTonUsd.toFixed(2) : "—"}</TableCell>
                    <TableCell className="text-right">{f.status === "CANDIDATE" ? fmtUsd(f.cost?.openingCapexUsd) : "—"}</TableCell>
                    <TableCell className="text-[11px]">{f.products.join(", ")}</TableCell>
                    <TableCell><SyntheticBadge provenance={f.provenance} /></TableCell>
                    <TableCell>{f.isDistribution && <Button size="sm" variant="ghost" onClick={() => setEditing(f)} aria-label={`Edit ${f.code}`}><Pencil /></Button>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent></Card>
        </TabsContent>

        <TabsContent value="customers">
          {customers.error && <ErrorState error={customers.error} />}
          <Card><CardContent className="p-0 px-2">
            <Table>
              <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Region</TableHead><TableHead>City</TableHead><TableHead className="text-right">Lat, Lon</TableHead><TableHead className="text-right">Demand, last 12 mo</TableHead><TableHead>Source</TableHead></TableRow></TableHeader>
              <TableBody>
                {(customers.data ?? []).map((c) => (
                  <TableRow key={c.code}>
                    <TableCell className="font-medium">{c.code}</TableCell><TableCell>{c.name}</TableCell><TableCell>{c.region}</TableCell><TableCell>{c.city}, {c.state}</TableCell>
                    <TableCell className="text-right">{c.latitude.toFixed(2)}, {c.longitude.toFixed(2)}</TableCell>
                    <TableCell className="text-right">{fmtTons(c.demandLast12mTons)}</TableCell><TableCell><SyntheticBadge provenance={c.provenance} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent></Card>
        </TabsContent>

        <TabsContent value="products">
          <Card><CardContent className="p-0 px-2">
            <Table>
              <TableHeader><TableRow><TableHead>SKU</TableHead><TableHead>Name</TableHead><TableHead>Family</TableHead><TableHead className="text-right">Value USD/t</TableHead><TableHead className="text-right">t/pallet</TableHead><TableHead>Source</TableHead></TableRow></TableHeader>
              <TableBody>
                {(products.data ?? []).map((p) => (
                  <TableRow key={p.sku}>
                    <TableCell className="font-medium">{p.sku}</TableCell><TableCell>{p.name}</TableCell><TableCell>{p.family}</TableCell>
                    <TableCell className="text-right">{fmtUsd(p.unitValueUsdPerTon)}</TableCell><TableCell className="text-right">{p.tonsPerPallet}</TableCell><TableCell><SyntheticBadge provenance={p.provenance} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent></Card>
        </TabsContent>

        <TabsContent value="demand">
          <Card>
            <CardHeader><CardTitle>Monthly demand by product</CardTitle><CardDescription>Short tons per month, stacked · persisted Demand records</CardDescription></CardHeader>
            <CardContent>
              {demand.error && <ErrorState error={demand.error} />}
              {demand.data && (
                <>
                  <ResponsiveContainer width="100%" height={300}>
                    <BarChart data={demand.data.rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid {...GRID} />
                      <XAxis dataKey="period" {...AXIS} tickFormatter={shortMonth} minTickGap={20} />
                      <YAxis {...AXIS} tickFormatter={kTons} width={44} />
                      <Tooltip cursor={{ fill: "var(--muted)" }} content={(p) => <ChartTooltip {...p} format={fmtTons} labelFormat={shortMonth} />} />
                      {demand.data.keys.map((k, i) => (
                        <Bar key={k} dataKey={k} stackId="p" fill={SERIES[i]} stroke="var(--chart-surface)" strokeWidth={1} radius={i === demand.data.keys.length - 1 ? [4, 4, 0, 0] : 0} />
                      ))}
                    </BarChart>
                  </ResponsiveContainer>
                  <Legend items={demand.data.keys.map((k, i) => ({ label: k, color: SERIES[i], shape: "square" }))} />
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="sources"><DataSourcesPanel /></TabsContent>
      </Tabs>
    </>
  );
}
