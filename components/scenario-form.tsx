"use client";

import { useQuery } from "@tanstack/react-query";
import { Checkbox, Input, Label, NativeSelect } from "@/components/ui/input";
import { api } from "@/lib/client";
import type { ScenarioParameters } from "@/lib/validations/scenario";

type FacilityLite = { code: string; name: string; status: string; isDistribution: boolean };
type ForecastLite = { id: string; name: string | null; status: string; horizonMonths: number; createdAt: string; method: string };

function NumField({
  id, label, value, onChange, step = 1, min, max, nullable = false, suffix, disabled,
}: {
  id: string; label: string; value: number | null; onChange: (v: number | null) => void;
  step?: number; min?: number; max?: number; nullable?: boolean; suffix?: string; disabled?: boolean;
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}{suffix && <span className="font-normal"> ({suffix})</span>}</Label>
      <Input
        id={id}
        type="number"
        step={step}
        min={min}
        max={max}
        disabled={disabled}
        placeholder={nullable ? "none" : undefined}
        value={value ?? ""}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === "") onChange(nullable ? null : 0);
          else onChange(Number(raw));
        }}
      />
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-2.5 border-t pt-3 first:border-t-0 first:pt-0">
      <legend className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</legend>
      {children}
    </fieldset>
  );
}

function CodeChips({ all, selected, onChange }: { all: FacilityLite[]; selected: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {all.map((f) => {
        const on = selected.includes(f.code);
        return (
          <button
            key={f.code}
            type="button"
            title={f.name}
            onClick={() => onChange(on ? selected.filter((c) => c !== f.code) : [...selected, f.code])}
            className={`rounded border px-1.5 py-0.5 text-[11px] ${on ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}
            aria-pressed={on}
          >
            {f.code}
          </button>
        );
      })}
    </div>
  );
}

export function ScenarioParametersForm({
  value,
  onChange,
  disabled,
}: {
  value: ScenarioParameters;
  onChange: (v: ScenarioParameters) => void;
  disabled?: boolean;
}) {
  const facilities = useQuery({ queryKey: ["facilities"], queryFn: () => api<FacilityLite[]>("/api/facilities") });
  const forecasts = useQuery({ queryKey: ["forecast-runs"], queryFn: () => api<(ForecastLite & { validation: unknown })[]>("/api/forecast-runs") });
  const dcs = (facilities.data ?? []).filter((f) => f.isDistribution);
  const candidates = dcs.filter((f) => f.status === "CANDIDATE");
  const existing = dcs.filter((f) => f.status === "EXISTING");
  const set = <K extends keyof ScenarioParameters>(k: K, v: ScenarioParameters[K]) => onChange({ ...value, [k]: v });

  return (
    <fieldset disabled={disabled} className="space-y-4 text-sm">
      <Section title="Demand basis">
        <div className="space-y-1">
          <Label htmlFor="demandSource">Source</Label>
          <NativeSelect id="demandSource" value={value.demandSource} onChange={(e) => set("demandSource", e.target.value as ScenarioParameters["demandSource"])}>
            <option value="HISTORICAL_12M">Trailing 12 months (history)</option>
            <option value="FORECAST">Next 12 months (forecast run)</option>
          </NativeSelect>
        </div>
        {value.demandSource === "FORECAST" && (
          <div className="space-y-1">
            <Label htmlFor="forecastRunId">Forecast run</Label>
            <NativeSelect id="forecastRunId" value={value.forecastRunId ?? ""} onChange={(e) => set("forecastRunId", e.target.value || null)}>
              <option value="">Select…</option>
              {(forecasts.data ?? []).filter((f) => f.status === "SUCCEEDED").map((f) => (
                <option key={f.id} value={f.id}>{f.name ?? f.id.slice(-6)} · {f.method} · {f.horizonMonths} mo</option>
              ))}
            </NativeSelect>
          </div>
        )}
        <NumField id="growth" label="Demand uplift" suffix="%" step={1} value={value.demandGrowthPct} onChange={(v) => set("demandGrowthPct", v ?? 0)} />
      </Section>

      <Section title="Network design">
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <Label>Eligible candidate sites</Label>
            <label className="flex items-center gap-1.5 text-xs">
              <Checkbox checked={value.candidateCodes === null} onChange={(e) => set("candidateCodes", e.target.checked ? null : [])} />
              All
            </label>
          </div>
          {value.candidateCodes !== null && (
            <CodeChips all={candidates} selected={value.candidateCodes} onChange={(v) => set("candidateCodes", v)} />
          )}
          {value.candidateCodes !== null && value.candidateCodes.length === 0 && (
            <p className="text-[11px] text-muted-foreground">None — existing network only.</p>
          )}
        </div>
        <div className="space-y-1">
          <Label>Force open</Label>
          <CodeChips all={dcs} selected={value.forceOpenCodes} onChange={(v) => set("forceOpenCodes", v)} />
        </div>
        <div className="space-y-1">
          <Label>Force closed</Label>
          <CodeChips all={existing} selected={value.forceClosedCodes} onChange={(v) => set("forceClosedCodes", v)} />
        </div>
        <label className="flex items-center gap-2 text-xs">
          <Checkbox checked={value.allowClosingExisting} onChange={(e) => set("allowClosingExisting", e.target.checked)} />
          Optimizer may close existing DCs (except must-remain-open)
        </label>
        <div className="grid grid-cols-2 gap-2">
          <NumField id="maxNew" label="Max new DCs" nullable value={value.maxNewWarehouses} min={0} onChange={(v) => set("maxNewWarehouses", v)} />
          <NumField id="budget" label="Capital budget" suffix="USD" nullable step={500000} value={value.capitalBudgetUsd} onChange={(v) => set("capitalBudgetUsd", v)} />
        </div>
      </Section>

      <Section title="Costs & capacity">
        <div className="grid grid-cols-2 gap-2">
          <NumField id="freight" label="Freight multiplier" suffix="×" step={0.05} min={0.1} value={value.freightMultiplier} onChange={(v) => set("freightMultiplier", v ?? 1)} />
          <NumField id="capMult" label="Capacity multiplier" suffix="×" step={0.05} min={0.1} value={value.capacityMultiplier} onChange={(v) => set("capacityMultiplier", v ?? 1)} />
          <NumField id="carry" label="Carrying rate" suffix="%/yr" step={1} value={value.inventoryCarryingRatePct} onChange={(v) => set("inventoryCarryingRatePct", v ?? 0)} />
          <NumField id="doc" label="Days of cover" step={1} value={value.daysOfCover} onChange={(v) => set("daysOfCover", v ?? 0)} />
          <NumField id="amort" label="Capex amortisation" suffix="yrs" step={1} min={1} value={value.capexAmortizationYears} onChange={(v) => set("capexAmortizationYears", v ?? 10)} />
          <NumField id="circ" label="Circuity factor" step={0.01} min={1} max={2} value={value.circuityFactor} onChange={(v) => set("circuityFactor", v ?? 1.17)} />
        </div>
        <div className="space-y-1">
          <Label>Per-site capacity multipliers</Label>
          {Object.entries(value.facilityCapacityOverrides).map(([code, mult]) => (
            <div key={code} className="flex items-center gap-2">
              <span className="w-16 text-xs">{code}</span>
              <Input type="number" step={0.05} min={0} value={mult} className="h-7"
                onChange={(e) => set("facilityCapacityOverrides", { ...value.facilityCapacityOverrides, [code]: Number(e.target.value) })} />
              <button type="button" className="text-xs text-muted-foreground hover:text-foreground"
                onClick={() => { const { [code]: _removed, ...rest } = value.facilityCapacityOverrides; set("facilityCapacityOverrides", rest); }}>
                Remove
              </button>
            </div>
          ))}
          <NativeSelect value="" onChange={(e) => e.target.value && set("facilityCapacityOverrides", { ...value.facilityCapacityOverrides, [e.target.value]: 0.8 })}>
            <option value="">Add site override…</option>
            {dcs.filter((f) => !(f.code in value.facilityCapacityOverrides)).map((f) => <option key={f.code} value={f.code}>{f.code} — {f.name}</option>)}
          </NativeSelect>
        </div>
      </Section>

      <Section title="Service & demand fulfilment">
        <label className="flex items-center gap-2 text-xs">
          <Checkbox checked={value.allowUnmetDemand} onChange={(e) => set("allowUnmetDemand", e.target.checked)} />
          Allow unmet demand (penalised)
        </label>
        <div className="grid grid-cols-2 gap-2">
          <NumField id="penalty" label="Unmet penalty" suffix="USD/t" step={100} disabled={!value.allowUnmetDemand} value={value.unmetPenaltyPerTonUsd} onChange={(v) => set("unmetPenaltyPerTonUsd", v ?? 0)} />
          <NumField id="radius" label="Service radius" suffix="mi" step={25} value={value.serviceRadiusMiles} onChange={(v) => set("serviceRadiusMiles", v ?? 500)} />
          <NumField id="minSvc" label="Min demand in radius" suffix="%" nullable value={value.minServiceLevelPct} onChange={(v) => set("minServiceLevelPct", v)} />
          <NumField id="maxLane" label="Max lane length" suffix="mi" nullable step={50} value={value.maxLaneDistanceMiles} onChange={(v) => set("maxLaneDistanceMiles", v)} />
        </div>
      </Section>

      <Section title="Financial evaluation">
        <div className="grid grid-cols-2 gap-2">
          <NumField id="disc" label="Discount rate" suffix="%" step={0.5} value={value.discountRatePct} onChange={(v) => set("discountRatePct", v ?? 8)} />
          <NumField id="horizon" label="Horizon" suffix="yrs" step={1} min={1} value={value.analysisHorizonYears} onChange={(v) => set("analysisHorizonYears", v ?? 10)} />
        </div>
      </Section>

      <Section title="Solver">
        <div className="grid grid-cols-2 gap-2">
          <NumField id="tl" label="Time limit" suffix="s" step={10} min={1} max={600} value={value.solverTimeLimitSeconds} onChange={(v) => set("solverTimeLimitSeconds", v ?? 60)} />
          <NumField id="gap" label="Relative MIP gap" step={0.0001} min={0} value={value.relativeMipGap} onChange={(v) => set("relativeMipGap", v ?? 0.0001)} />
        </div>
      </Section>
    </fieldset>
  );
}
