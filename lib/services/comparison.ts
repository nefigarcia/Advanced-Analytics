/**
 * Pure scenario comparison and financial evaluation.
 *
 * Savings are computed on OPERATING cost (total annual logistics cost minus
 * annualised capex) so that the one-time investment is evaluated separately:
 *   payback = incremental investment / annual operating savings
 *   NPV     = -investment + Σ_{t=1..H} savings / (1+r)^t
 *   ROI     = (savings × H − investment) / investment            (undiscounted)
 * Financials are reported only when both runs are optimal/feasible and serve
 * the same demand basis (±1 %); otherwise the reason is stated.
 */
import type { CostBreakdown, OptimizationKpis } from "../validations/compute";

export type ComparableRun = {
  scenarioId: string;
  scenarioName: string;
  scenarioType: string;
  runId: string | null;
  runCreatedAt: string | null;
  solverStatus: string | null;
  isOptimal: boolean | null;
  relativeGap: number | null;
  costBreakdown: CostBreakdown | null;
  kpis: OptimizationKpis | null;
  demandBasis: string | null;
  discountRatePct: number;
  analysisHorizonYears: number;
};

export type ComparisonRow = {
  scenarioId: string;
  scenarioName: string;
  scenarioType: string;
  runId: string | null;
  solverStatus: string | null;
  isOptimal: boolean | null;
  hasResult: boolean;
  totalAnnualCostUsd: number | null;
  operatingCostUsd: number | null;
  transportCostUsd: number | null;
  facilityCostUsd: number | null;
  handlingCostUsd: number | null;
  inventoryCostUsd: number | null;
  unmetPenaltyUsd: number | null;
  avgUtilizationPct: number | null;
  fulfillmentPct: number | null;
  serviceRadiusPct: number | null;
  avgTransitDays: number | null;
  avgOutboundMiles: number | null;
  totalDemandTons: number | null;
  openWarehouses: number | null;
  investmentUsd: number | null;
  costPerTonUsd: number | null;
  vsBaseline: {
    comparable: boolean;
    reason: string | null;
    totalCostDeltaUsd: number | null;
    annualOperatingSavingsUsd: number | null;
    incrementalInvestmentUsd: number | null;
    paybackYears: number | null;
    npvUsd: number | null;
    roiPct: number | null;
  } | null;
};

export function npv(investment: number, annualSavings: number, ratePct: number, years: number): number {
  const r = ratePct / 100;
  let pv = 0;
  for (let t = 1; t <= years; t++) pv += annualSavings / (1 + r) ** t;
  return pv - investment;
}

function toRow(r: ComparableRun): Omit<ComparisonRow, "vsBaseline"> {
  const b = r.costBreakdown;
  const k = r.kpis;
  const has = !!b && !!k;
  return {
    scenarioId: r.scenarioId,
    scenarioName: r.scenarioName,
    scenarioType: r.scenarioType,
    runId: r.runId,
    solverStatus: r.solverStatus,
    isOptimal: r.isOptimal,
    hasResult: has,
    totalAnnualCostUsd: b?.total_usd ?? null,
    operatingCostUsd: b ? b.total_usd - b.annualized_capex_usd : null,
    transportCostUsd: b ? b.inbound_transport_usd + b.outbound_transport_usd : null,
    facilityCostUsd: b ? b.fixed_facility_usd + b.annualized_capex_usd + b.annualized_closing_usd : null,
    handlingCostUsd: b?.handling_usd ?? null,
    inventoryCostUsd: b?.inventory_carrying_usd ?? null,
    unmetPenaltyUsd: b?.unmet_demand_penalty_usd ?? null,
    avgUtilizationPct: k?.avg_warehouse_utilization_pct ?? null,
    fulfillmentPct: k?.fulfillment_pct ?? null,
    serviceRadiusPct: k?.demand_within_service_radius_pct ?? null,
    avgTransitDays: k?.weighted_avg_transit_days ?? null,
    avgOutboundMiles: k?.weighted_avg_outbound_miles ?? null,
    totalDemandTons: k?.total_demand_tons ?? null,
    openWarehouses: k?.open_warehouses ?? null,
    investmentUsd: k?.investment_usd ?? null,
    costPerTonUsd: k?.logistics_cost_per_ton_usd ?? null,
  };
}

export function compareScenarios(runs: ComparableRun[], baselineScenarioId?: string): {
  baselineScenarioId: string | null;
  rows: ComparisonRow[];
} {
  const baseline =
    runs.find((r) => r.scenarioId === baselineScenarioId) ??
    runs.find((r) => r.scenarioType === "BASELINE") ??
    runs[0];
  const base = baseline ? toRow(baseline) : null;

  const rows = runs.map((r): ComparisonRow => {
    const row = toRow(r);
    if (!base || r.scenarioId === baseline!.scenarioId) return { ...row, vsBaseline: null };
    const fail = (reason: string) => ({
      ...row,
      vsBaseline: {
        comparable: false,
        reason,
        totalCostDeltaUsd: row.totalAnnualCostUsd != null && base.totalAnnualCostUsd != null
          ? row.totalAnnualCostUsd - base.totalAnnualCostUsd : null,
        annualOperatingSavingsUsd: null,
        incrementalInvestmentUsd: null,
        paybackYears: null,
        npvUsd: null,
        roiPct: null,
      },
    });
    if (!row.hasResult) return fail("No feasible optimization result for this scenario");
    if (!base.hasResult) return fail("Baseline has no feasible optimization result");
    const dBase = base.totalDemandTons ?? 0;
    const dThis = row.totalDemandTons ?? 0;
    if (dBase > 0 && Math.abs(dThis - dBase) / dBase > 0.01) {
      return fail(
        `Different demand basis (${Math.round(dThis).toLocaleString()} vs ${Math.round(dBase).toLocaleString()} t) — costs are not like-for-like`,
      );
    }
    const savings = base.operatingCostUsd! - row.operatingCostUsd!;
    const investment = (row.investmentUsd ?? 0) - (base.investmentUsd ?? 0);
    let paybackYears: number | null = null;
    let npvUsd: number | null = null;
    let roiPct: number | null = null;
    let reason: string | null = null;
    if (investment > 0 && savings > 0) {
      paybackYears = investment / savings;
      npvUsd = npv(investment, savings, r.discountRatePct, r.analysisHorizonYears);
      roiPct = ((savings * r.analysisHorizonYears - investment) / investment) * 100;
    } else if (investment > 0) {
      reason = "Investment without operating savings — no payback";
      npvUsd = npv(investment, savings, r.discountRatePct, r.analysisHorizonYears);
    } else {
      reason = "No incremental investment — ROI/payback not applicable";
    }
    return {
      ...row,
      vsBaseline: {
        comparable: true,
        reason,
        totalCostDeltaUsd: row.totalAnnualCostUsd! - base.totalAnnualCostUsd!,
        annualOperatingSavingsUsd: savings,
        incrementalInvestmentUsd: investment,
        paybackYears,
        npvUsd,
        roiPct,
      },
    };
  });
  return { baselineScenarioId: baseline?.scenarioId ?? null, rows };
}
