"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Play, Save } from "lucide-react";
import { ErrorState, PageHeader, RunStatusBadge, SolverStatusBadge, SyntheticBanner, Warnings } from "@/components/common";
import { OptimizationResults } from "@/components/optimization-results";
import { ScenarioParametersForm } from "@/components/scenario-form";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label, NativeSelect } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api, isActive } from "@/lib/client";
import type { OptimizationRunDetail, RunListItem, ScenarioListItem } from "@/lib/types";
import { fmtDateTime, fmtUsdCompact } from "@/lib/utils";
import type { ScenarioParameters } from "@/lib/validations/scenario";

function Studio() {
  const router = useRouter();
  const sp = useSearchParams();
  const qc = useQueryClient();
  const scenarioId = sp.get("scenario") ?? "";
  const runParam = sp.get("run") ?? "";
  const [draft, setDraft] = useState<ScenarioParameters | null>(null);
  const [launchWarnings, setLaunchWarnings] = useState<string[]>([]);

  const scenarios = useQuery({ queryKey: ["scenarios"], queryFn: () => api<ScenarioListItem[]>("/api/scenarios") });
  const scenario = scenarios.data?.find((s) => s.id === scenarioId) ?? null;

  useEffect(() => {
    if (!scenarioId && scenarios.data?.length) router.replace(`/optimization?scenario=${scenarios.data[0].id}`);
  }, [scenarioId, scenarios.data, router]);
  useEffect(() => {
    setDraft(scenario ? scenario.parameters : null);
  }, [scenario]);

  const runs = useQuery({
    queryKey: ["optimization-runs", scenarioId],
    queryFn: () => api<RunListItem[]>(`/api/optimization-runs?scenarioId=${scenarioId}&limit=20`),
    enabled: !!scenarioId,
    refetchInterval: (q) => (q.state.data?.some((r) => isActive(r.status)) ? 3000 : false),
  });
  const runId = runParam || runs.data?.[0]?.id || "";

  const run = useQuery({
    queryKey: ["optimization-run", runId],
    queryFn: () => api<OptimizationRunDetail>(`/api/optimization-runs/${runId}`),
    enabled: !!runId,
    refetchInterval: (q) => (isActive(q.state.data?.status) ? 1500 : false),
  });
  useEffect(() => {
    if (run.data && !isActive(run.data.status)) {
      qc.invalidateQueries({ queryKey: ["optimization-runs", scenarioId] });
      qc.invalidateQueries({ queryKey: ["scenarios"] });
    }
  }, [run.data?.status, qc, scenarioId, run.data]);

  const dirty = !!draft && !!scenario && JSON.stringify(draft) !== JSON.stringify(scenario.parameters);

  const save = useMutation({
    mutationFn: () => api(`/api/scenarios/${scenarioId}`, { method: "PATCH", json: { parameters: draft } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["scenarios"] }),
  });
  const launch = useMutation({
    mutationFn: async () => {
      if (dirty) await save.mutateAsync();
      return api<{ runId: string; warnings: string[] }>(`/api/scenarios/${scenarioId}/run-optimization`, { method: "POST" });
    },
    onSuccess: (r) => {
      setLaunchWarnings(r.warnings ?? []);
      qc.invalidateQueries({ queryKey: ["optimization-runs", scenarioId] });
      router.replace(`/optimization?scenario=${scenarioId}&run=${r.runId}`);
    },
  });

  return (
    <>
      <PageHeader
        title="Optimization Studio"
        description="Configure a scenario, solve the capacitated facility-location MILP with OR-Tools, and inspect site decisions, costs and allocations."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => save.mutate()} disabled={!dirty || save.isPending}>
              <Save /> {save.isPending ? "Saving…" : "Save parameters"}
            </Button>
            <Button size="sm" onClick={() => launch.mutate()} disabled={!scenarioId || launch.isPending || isActive(run.data?.status)}>
              {launch.isPending || isActive(run.data?.status) ? <Loader2 className="animate-spin" /> : <Play />} Run optimization
            </Button>
          </>
        }
      />
      <SyntheticBanner />
      {scenarios.error && <ErrorState error={scenarios.error} />}
      {launch.error && <div className="mb-3"><ErrorState error={launch.error} /></div>}
      {save.error && <div className="mb-3"><ErrorState error={save.error} /></div>}

      <div className="grid gap-4 xl:grid-cols-[340px_1fr]">
        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle>Scenario</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <NativeSelect value={scenarioId} onChange={(e) => router.replace(`/optimization?scenario=${e.target.value}`)} aria-label="Scenario">
                {(scenarios.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </NativeSelect>
              {scenario?.description && <p className="text-xs text-muted-foreground">{scenario.description}</p>}
              {scenario?.issues.length ? <Warnings items={scenario.issues} /> : null}
              {draft ? <ScenarioParametersForm value={draft} onChange={setDraft} /> : <Skeleton className="h-96" />}
            </CardContent>
          </Card>
        </div>

        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>Run history</CardTitle>
                <CardDescription>Each run stores an immutable input snapshot; results stay reproducible after master-data edits.</CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor="runSel" className="sr-only">Run</Label>
                <NativeSelect id="runSel" className="w-72" value={runId} onChange={(e) => router.replace(`/optimization?scenario=${scenarioId}&run=${e.target.value}`)}>
                  {(runs.data ?? []).map((r) => (
                    <option key={r.id} value={r.id}>
                      {fmtDateTime(r.createdAt)} · {r.solverStatus ?? r.status} · {fmtUsdCompact(r.totalAnnualCostUsd)}
                    </option>
                  ))}
                  {!runs.data?.length && <option value="">No runs yet</option>}
                </NativeSelect>
              </div>
            </CardHeader>
            {run.data && (
              <CardContent className="flex flex-wrap items-center gap-3 text-xs">
                <RunStatusBadge status={run.data.status} />
                {run.data.solverStatus && <SolverStatusBadge status={run.data.solverStatus} gap={run.data.relativeGap} />}
                <span className="text-muted-foreground">Queued {fmtDateTime(run.data.queuedAt)}</span>
                {isActive(run.data.status) && <span className="text-muted-foreground">Polling… deadline {fmtDateTime(run.data.timeoutAt)}</span>}
              </CardContent>
            )}
          </Card>

          {launchWarnings.length > 0 && isActive(run.data?.status) && <Warnings items={launchWarnings} />}
          {run.error && <ErrorState error={run.error} />}
          {run.isLoading && runId && <Skeleton className="h-64" />}
          {isActive(run.data?.status) && (
            <Card className="flex items-center gap-3 p-6 text-sm">
              <Loader2 className="size-5 animate-spin text-primary" />
              Solving on the compute service… results appear automatically.
            </Card>
          )}
          {run.data && <OptimizationResults run={run.data} />}
          {!runId && !runs.isLoading && scenarioId && (
            <Card className="p-8 text-center text-sm text-muted-foreground">No runs for this scenario yet — press <strong>Run optimization</strong>.</Card>
          )}
        </div>
      </div>
    </>
  );
}

export default function OptimizationPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Studio />
    </Suspense>
  );
}
