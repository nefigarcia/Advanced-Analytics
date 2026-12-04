/**
 * Pure translation: persisted master data + scenario parameters → compute
 * payload. No I/O, so it is unit-tested directly and the exact output is
 * stored as the run's input snapshot.
 */
import type { OptimizationRequest } from "../validations/compute";
import type { ScenarioParameters } from "../validations/scenario";

export type RateInput = { rate_per_ton_mile_usd: number; fixed_per_ton_usd: number; fuel_surcharge_pct: number };

export type MasterFacility = {
  code: string;
  name: string;
  isProduction: boolean;
  isDistribution: boolean;
  status: "EXISTING" | "CANDIDATE" | "CLOSED";
  latitude: number;
  longitude: number;
  mustRemainOpen: boolean;
  products: string[];
  cost: {
    fixedAnnualCostUsd: number;
    handlingCostPerTonUsd: number;
    openingCapexUsd: number;
    closingCostUsd: number;
  } | null;
  capacity: { throughputTonsPerYear: number; storageTons: number | null } | null;
  productCapacities: Record<string, number>;
};

export type MasterData = {
  facilities: MasterFacility[];
  products: { sku: string; unitValueUsdPerTon: number }[];
  customers: { code: string; latitude: number; longitude: number }[];
  rates: { inbound: RateInput; outbound: RateInput };
  laneRules: OptimizationRequest["lane_rules"];
};

/** customerCode → sku → tons/yr */
export type DemandMatrix = Record<string, Record<string, number>>;

export function buildOptimizationPayload(
  master: MasterData,
  demand: DemandMatrix,
  p: ScenarioParameters,
): { payload: OptimizationRequest; warnings: string[] } {
  const warnings: string[] = [];
  const knownCodes = new Set(master.facilities.map((f) => f.code));
  const checkCodes = (label: string, codes: Iterable<string>) => {
    const unknown = [...codes].filter((c) => !knownCodes.has(c));
    if (unknown.length) warnings.push(`${label} references unknown facility codes: ${unknown.join(", ")}`);
  };
  checkCodes("forceOpenCodes", p.forceOpenCodes);
  checkCodes("forceClosedCodes", p.forceClosedCodes);
  checkCodes("candidateCodes", p.candidateCodes ?? []);
  checkCodes("facilityCapacityOverrides", Object.keys(p.facilityCapacityOverrides));
  checkCodes("facilityCostOverrides", Object.keys(p.facilityCostOverrides));

  const forceOpen = new Set(p.forceOpenCodes);
  const forceClosed = new Set(p.forceClosedCodes);
  const conflicts = [...forceOpen].filter((c) => forceClosed.has(c));
  if (conflicts.length) {
    warnings.push(`Codes both force-opened and force-closed (force-open wins): ${conflicts.join(", ")}`);
    conflicts.forEach((c) => forceClosed.delete(c));
  }
  const eligibleCandidates = p.candidateCodes === null ? null : new Set(p.candidateCodes);

  const plants: OptimizationRequest["plants"] = master.facilities
    .filter((f) => f.isProduction && f.status !== "CLOSED")
    .map((f) => ({
      code: f.code,
      latitude: f.latitude,
      longitude: f.longitude,
      products: f.products,
      production_capacity_tons: f.productCapacities,
      total_capacity_tons: f.capacity?.throughputTonsPerYear ?? null,
    }))
    .filter((pl) => {
      if (!pl.products.length) warnings.push(`Plant ${pl.code} produces no products and was excluded.`);
      return pl.products.length > 0;
    });

  const warehouses: OptimizationRequest["warehouses"] = [];
  for (const f of master.facilities) {
    if (!f.isDistribution || f.status === "CLOSED") continue;
    if (!f.cost || !f.capacity) {
      warnings.push(`Warehouse ${f.code} lacks cost or capacity data and was excluded.`);
      continue;
    }
    if (!f.products.length) {
      warnings.push(`Warehouse ${f.code} stocks no products and was excluded.`);
      continue;
    }
    const capMult = p.capacityMultiplier * (p.facilityCapacityOverrides[f.code] ?? 1);
    const costMult = p.facilityCostOverrides[f.code] ?? 1;
    const isCandidate = f.status === "CANDIDATE";
    const open = forceOpen.has(f.code);
    const closed =
      !open && (forceClosed.has(f.code) || (isCandidate && eligibleCandidates !== null && !eligibleCandidates.has(f.code)));
    if (closed && f.mustRemainOpen) {
      warnings.push(`${f.code} is marked must-remain-open; force-close ignored.`);
    }
    warehouses.push({
      code: f.code,
      name: f.name,
      latitude: f.latitude,
      longitude: f.longitude,
      status: isCandidate ? "CANDIDATE" : "EXISTING",
      must_remain_open: f.mustRemainOpen && !isCandidate,
      force_open: open,
      force_closed: closed && !(f.mustRemainOpen && !isCandidate),
      fixed_annual_cost_usd: f.cost.fixedAnnualCostUsd * costMult,
      handling_cost_per_ton_usd: f.cost.handlingCostPerTonUsd,
      opening_capex_usd: isCandidate ? f.cost.openingCapexUsd : 0,
      closing_cost_usd: isCandidate ? 0 : f.cost.closingCostUsd,
      throughput_capacity_tons: f.capacity.throughputTonsPerYear * capMult,
      storage_capacity_tons: f.capacity.storageTons == null ? null : f.capacity.storageTons * capMult,
      products: f.products,
    });
  }

  const growth = 1 + p.demandGrowthPct / 100;
  const customers: OptimizationRequest["customers"] = [];
  const skus = new Set(master.products.map((x) => x.sku));
  for (const c of master.customers) {
    const d = demand[c.code];
    if (!d) continue;
    const demand_tons: Record<string, number> = {};
    for (const [sku, q] of Object.entries(d)) {
      if (!skus.has(sku)) {
        warnings.push(`Demand for unknown SKU ${sku} at ${c.code} ignored.`);
        continue;
      }
      if (q > 0) demand_tons[sku] = round(q * growth, 3);
    }
    if (Object.keys(demand_tons).length) {
      customers.push({ code: c.code, latitude: c.latitude, longitude: c.longitude, demand_tons });
    }
  }
  if (!customers.length) warnings.push("No positive demand found for the selected demand basis.");
  if (!warehouses.length) warnings.push("No eligible warehouses.");
  if (!plants.length) warnings.push("No active plants.");

  const payload: OptimizationRequest = {
    products: master.products.map((x) => ({ sku: x.sku, unit_value_usd_per_ton: x.unitValueUsdPerTon })),
    plants,
    warehouses,
    customers,
    default_rates: { inbound: master.rates.inbound, outbound: master.rates.outbound },
    lane_rules: master.laneRules,
    settings: {
      allow_unmet_demand: p.allowUnmetDemand,
      unmet_penalty_per_ton_usd: p.unmetPenaltyPerTonUsd,
      allow_closing_existing: p.allowClosingExisting,
      max_new_warehouses: p.maxNewWarehouses,
      capital_budget_usd: p.capitalBudgetUsd,
      max_lane_distance_miles: p.maxLaneDistanceMiles,
      service_radius_miles: p.serviceRadiusMiles,
      min_service_level_pct: p.minServiceLevelPct,
      inventory_carrying_rate_pct: p.inventoryCarryingRatePct,
      days_of_cover: p.daysOfCover,
      capex_amortization_years: p.capexAmortizationYears,
      freight_multiplier: p.freightMultiplier,
      circuity_factor: p.circuityFactor,
      truck_miles_per_day: 500,
      time_limit_seconds: p.solverTimeLimitSeconds,
      relative_mip_gap: p.relativeMipGap,
      solver: "SCIP",
    },
  };
  return { payload, warnings };
}

function round(v: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/** Stable JSON (sorted keys) for hashing input snapshots. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(",")}}`;
}
