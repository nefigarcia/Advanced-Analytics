"use client";

import { AlertTriangle, CheckCircle2, CircleDashed, Clock, FlaskConical, Info, Loader2, OctagonX, TimerOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-0.5 max-w-3xl text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Stat tile: label, value, optional context line. Value stays in text ink. */
export function StatTile({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: "good" | "warning" | "critical";
}) {
  return (
    <Card className="p-3.5">
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold">{value}</div>
      {sub && (
        <div
          className={cn(
            "mt-0.5 text-xs text-muted-foreground",
            tone === "good" && "text-delta-good",
            tone === "critical" && "text-critical",
          )}
        >
          {sub}
        </div>
      )}
    </Card>
  );
}

const RUN_STATUS: Record<string, { variant: "good" | "warning" | "critical" | "secondary" | "serious"; icon: React.ElementType; label: string }> = {
  QUEUED: { variant: "secondary", icon: Clock, label: "Queued" },
  RUNNING: { variant: "secondary", icon: Loader2, label: "Running" },
  SUCCEEDED: { variant: "good", icon: CheckCircle2, label: "Succeeded" },
  FAILED: { variant: "critical", icon: OctagonX, label: "Failed" },
  TIMED_OUT: { variant: "serious", icon: TimerOff, label: "Timed out" },
};

export function RunStatusBadge({ status }: { status: string }) {
  const s = RUN_STATUS[status] ?? { variant: "secondary" as const, icon: CircleDashed, label: status };
  const Icon = s.icon;
  return (
    <Badge variant={s.variant}>
      <Icon className={cn(status === "RUNNING" && "animate-spin")} />
      {s.label}
    </Badge>
  );
}

export function SolverStatusBadge({ status, gap }: { status: string | null; gap?: number | null }) {
  if (!status) return <span className="text-muted-foreground">—</span>;
  const map: Record<string, { v: "good" | "warning" | "critical" | "secondary"; icon: React.ElementType }> = {
    OPTIMAL: { v: "good", icon: CheckCircle2 },
    FEASIBLE: { v: "warning", icon: AlertTriangle },
    INFEASIBLE: { v: "critical", icon: OctagonX },
  };
  const m = map[status] ?? { v: "secondary" as const, icon: Info };
  const Icon = m.icon;
  return (
    <Badge variant={m.v} title={gap != null ? `Relative MIP gap ${(gap * 100).toFixed(4)}%` : undefined}>
      <Icon />
      {status}
      {gap != null && status !== "INFEASIBLE" ? ` · gap ${(gap * 100).toFixed(3)}%` : ""}
    </Badge>
  );
}

export function SyntheticBadge({ provenance = "SYNTHETIC" }: { provenance?: string }) {
  if (provenance !== "SYNTHETIC") return <Badge variant="outline">{provenance.replace("_", " ")}</Badge>;
  return (
    <Badge variant="synthetic" title="Synthetic development data — not verified Kingspan data">
      <FlaskConical />
      Synthetic
    </Badge>
  );
}

export function SyntheticBanner() {
  return (
    <div className="mb-4 flex items-start gap-2 rounded-md border border-dashed border-muted-foreground/40 bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
      <FlaskConical className="mt-0.5 size-3.5 shrink-0" />
      <span>
        Network, cost and demand records marked <strong>Synthetic</strong> are geographically plausible development data,
        not verified Kingspan data. Results are real solver/simulation output on that data.
      </span>
    </div>
  );
}

export function ErrorState({ error, hint }: { error: unknown; hint?: string }) {
  const msg = error instanceof Error ? error.message : String(error);
  return (
    <div className="flex items-start gap-2 rounded-md border border-critical/40 bg-critical/5 px-3 py-2.5 text-sm">
      <OctagonX className="mt-0.5 size-4 shrink-0 text-critical" />
      <div>
        <div className="font-medium">Error</div>
        <div className="text-muted-foreground">{msg}</div>
        {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
      </div>
    </div>
  );
}

export function Warnings({ items }: { items: string[] | null | undefined }) {
  if (!items?.length) return null;
  return (
    <div className="space-y-1 rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-xs">
      <div className="flex items-center gap-1.5 font-medium">
        <AlertTriangle className="size-3.5" /> Computational warnings ({items.length})
      </div>
      <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
        {items.map((w, i) => (
          <li key={i}>{w}</li>
        ))}
      </ul>
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-md border border-dashed px-4 py-8 text-center">
      <div className="text-sm font-medium">{title}</div>
      {children && <div className="mt-1 text-xs text-muted-foreground">{children}</div>}
    </div>
  );
}

export function Explain({ children }: { children: React.ReactNode }) {
  return (
    <details className="group rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
      <summary className="flex cursor-pointer items-center gap-1.5 font-medium text-foreground">
        <Info className="size-3.5" /> How this is calculated
      </summary>
      <div className="mt-2 space-y-1.5 leading-relaxed">{children}</div>
    </details>
  );
}

/** Legend row: colored swatch carries identity, text stays in ink. */
export function Legend({ items }: { items: { label: string; color: string; shape?: "dot" | "line" | "square" }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1.5">
          <span
            className={cn(
              "inline-block",
              i.shape === "line" ? "h-0.5 w-4" : i.shape === "square" ? "size-2.5 rounded-[2px]" : "size-2.5 rounded-full",
            )}
            style={{ background: i.color }}
          />
          {i.label}
        </span>
      ))}
    </div>
  );
}
