"use client";

import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, OctagonX, RefreshCw } from "lucide-react";
import { ErrorState, PageHeader } from "@/components/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/client";
import { fmtDateTime } from "@/lib/utils";

type Health = {
  ok: boolean;
  checkedInMs: number;
  environment: string;
  database: {
    ok: boolean; error?: string; configured: boolean; driver: string | null; host: string | null; directUrlConfigured: boolean;
    latencyMs?: number; migrations?: { name: string; finishedAt: string | null }[]; counts?: { facilities: number; demandRows: number };
  };
  compute: {
    ok: boolean; error?: string; url: string; apiKeyConfigured: boolean; version?: string; auth_mode?: string;
    solvers?: Record<string, boolean>; uptime_seconds?: number;
  };
  sap: { enabled: boolean; hostConfigured: boolean; credentialsConfigured: boolean };
};

function Status({ ok }: { ok: boolean }) {
  return ok ? <Badge variant="good"><CheckCircle2 /> Healthy</Badge> : <Badge variant="critical"><OctagonX /> Unavailable</Badge>;
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (<><dt className="text-muted-foreground">{k}</dt><dd className="break-all">{v}</dd></>);
}

export default function SettingsPage() {
  const h = useQuery({ queryKey: ["health-full"], queryFn: () => api<Health>("/api/health") });
  const d = h.data;
  return (
    <>
      <PageHeader
        title="Settings"
        description="Runtime configuration and service health. Secrets are never sent to the browser — only whether they are configured."
        actions={<Button size="sm" variant="outline" onClick={() => h.refetch()} disabled={h.isFetching}><RefreshCw className={h.isFetching ? "animate-spin" : ""} /> Re-check</Button>}
      />
      {h.error && <ErrorState error={h.error} />}
      {h.isLoading && <Skeleton className="h-48" />}
      {d && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader><CardTitle className="flex items-center justify-between">Prisma Postgres <Status ok={d.database.ok} /></CardTitle><CardDescription>Managed database via Prisma ORM 7</CardDescription></CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[120px_1fr] gap-y-1 text-xs">
                <Row k="DATABASE_URL" v={d.database.configured ? "configured" : "missing"} />
                <Row k="DIRECT_URL" v={d.database.directUrlConfigured ? "configured" : "not set (falls back to DATABASE_URL)"} />
                <Row k="Driver" v={d.database.driver ?? "—"} />
                <Row k="Host" v={d.database.host ?? "—"} />
                {d.database.latencyMs != null && <Row k="Latency" v={`${d.database.latencyMs} ms`} />}
                {d.database.counts && <Row k="Records" v={`${d.database.counts.facilities} facilities · ${d.database.counts.demandRows.toLocaleString()} demand rows`} />}
                {d.database.error && <Row k="Error" v={<span className="text-critical">{d.database.error}</span>} />}
              </dl>
              {d.database.migrations && (
                <div className="mt-3 text-xs">
                  <div className="mb-1 font-medium">Applied migrations</div>
                  {d.database.migrations.length === 0 ? <p className="text-muted-foreground">None — run <code>npm run db:migrate:deploy</code>.</p> : (
                    <ul className="space-y-0.5">{d.database.migrations.map((m) => <li key={m.name} className="font-mono text-[11px]">{m.name} {m.finishedAt ? `· ${fmtDateTime(m.finishedAt)}` : <Badge variant="critical">failed</Badge>}</li>)}</ul>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="flex items-center justify-between">Compute API <Status ok={d.compute.ok} /></CardTitle><CardDescription>Python FastAPI · OR-Tools · SimPy · statsmodels</CardDescription></CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[120px_1fr] gap-y-1 text-xs">
                <Row k="PYTHON_API_URL" v={d.compute.url} />
                <Row k="API key" v={d.compute.apiKeyConfigured ? "configured" : <span className="text-critical">missing or placeholder</span>} />
                {d.compute.version && <Row k="Version" v={d.compute.version} />}
                {d.compute.auth_mode && <Row k="Auth mode" v={d.compute.auth_mode} />}
                {d.compute.solvers && <Row k="MILP solvers" v={Object.entries(d.compute.solvers).filter(([, ok]) => ok).map(([s]) => s).join(", ") || "none"} />}
                {d.compute.uptime_seconds != null && <Row k="Uptime" v={`${Math.round(d.compute.uptime_seconds / 60)} min`} />}
                {d.compute.error && <Row k="Error" v={<span className="text-critical">{d.compute.error}</span>} />}
              </dl>
              {d.environment !== "development" && d.compute.url.includes("localhost") && (
                <p className="mt-3 rounded border border-warning/50 bg-warning/10 p-2 text-xs">PYTHON_API_URL points to localhost in a non-development environment. Vercel cannot reach a container on your machine — deploy the compute image and set its HTTPS URL.</p>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="flex items-center justify-between">SAP Datasphere {d.sap.enabled ? <Badge variant="good">Enabled</Badge> : <Badge variant="secondary">Disabled</Badge>}</CardTitle><CardDescription>Optional ingestion (Data Management → Data sources)</CardDescription></CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[120px_1fr] gap-y-1 text-xs">
                <Row k="Host" v={d.sap.hostConfigured ? "configured" : "not set"} />
                <Row k="OAuth client" v={d.sap.credentialsConfigured ? "configured" : "not set"} />
                <Row k="Environment" v={d.environment} />
              </dl>
              <p className="mt-3 text-xs text-muted-foreground">Enable authentication on this application (e.g. SSO in front of Vercel) before loading real Kingspan business data.</p>
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
