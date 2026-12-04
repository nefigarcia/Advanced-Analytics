"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  Boxes,
  Database,
  FlaskConical,
  GitCompareArrows,
  LayoutDashboard,
  LineChart,
  Map,
  Network,
  Settings,
  CircleCheck,
  CircleAlert,
} from "lucide-react";
import { api } from "@/lib/client";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/network", label: "Network Explorer", icon: Map },
  { href: "/optimization", label: "Optimization Studio", icon: Network },
  { href: "/simulation", label: "Simulation Lab", icon: FlaskConical },
  { href: "/forecasting", label: "Demand Forecasting", icon: LineChart },
  { href: "/scenarios", label: "Scenario Comparison", icon: GitCompareArrows },
  { href: "/data", label: "Data Management", icon: Database },
  { href: "/settings", label: "Settings", icon: Settings },
];

type Health = { ok: boolean; database: { ok: boolean }; compute: { ok: boolean } };

function StatusDot({ ok, label }: { ok: boolean | undefined; label: string }) {
  const Icon = ok ? CircleCheck : CircleAlert;
  return (
    <span className="flex items-center gap-1.5 text-[11px]">
      <Icon className={cn("size-3.5", ok === undefined ? "text-sidebar-foreground/50" : ok ? "text-good" : "text-serious")} />
      {label}
      <span className="sr-only">{ok ? "online" : "offline"}</span>
    </span>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => api<Health>("/api/health"),
    refetchInterval: 60_000,
    retry: 0,
  });
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-56 shrink-0 flex-col bg-sidebar text-sidebar-foreground md:flex">
        <div className="flex items-center gap-2 px-4 py-4">
          <Boxes className="size-6 text-[var(--seq-250)]" />
          <div className="leading-tight">
            <div className="text-sm font-semibold text-white">Kingspan SCI</div>
            <div className="text-[10px] uppercase tracking-wider text-sidebar-foreground/70">Supply Chain Intelligence</div>
          </div>
        </div>
        <nav className="flex-1 space-y-0.5 px-2">
          {NAV.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                className={cn(
                  "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] transition-colors",
                  active ? "bg-sidebar-active font-medium text-white" : "hover:bg-sidebar-active/60 hover:text-white",
                )}
              >
                <Icon className="size-4" />
                {label}
              </Link>
            );
          })}
        </nav>
        <div className="space-y-1.5 border-t border-white/10 px-4 py-3">
          <StatusDot ok={health.data?.database.ok} label="Prisma Postgres" />
          <StatusDot ok={health.data?.compute.ok} label="Compute API" />
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b bg-background/95 px-4 py-2 backdrop-blur md:hidden">
          <Boxes className="size-5 text-primary" />
          <span className="text-sm font-semibold">Kingspan SCI</span>
          <nav className="ml-auto flex gap-1 overflow-x-auto">
            {NAV.map(({ href, icon: Icon, label }) => (
              <Link key={href} href={href} aria-label={label} className={cn("rounded p-1.5", pathname.startsWith(href) && "bg-accent")}>
                <Icon className="size-4" />
              </Link>
            ))}
          </nav>
        </header>
        <main className="flex-1 px-4 py-5 md:px-6">{children}</main>
      </div>
    </div>
  );
}
