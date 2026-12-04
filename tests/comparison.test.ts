import { describe, expect, it } from "vitest";
import { compareScenarios, npv, type ComparableRun } from "@/lib/services/comparison";

function run(id: string, type: string, total: number, capexAnn: number, investment: number, demand = 1000): ComparableRun {
  return {
    scenarioId: id, scenarioName: id, scenarioType: type, runId: `r-${id}`, runCreatedAt: null, solverStatus: "OPTIMAL",
    isOptimal: true, relativeGap: 0, demandBasis: "hist", discountRatePct: 8, analysisHorizonYears: 10,
    costBreakdown: {
      fixed_facility_usd: 100, annualized_capex_usd: capexAnn, annualized_closing_usd: 0, inbound_transport_usd: 10,
      outbound_transport_usd: total - 110 - capexAnn, handling_usd: 0, inventory_carrying_usd: 0, unmet_demand_penalty_usd: 0, total_usd: total,
    },
    kpis: {
      total_demand_tons: demand, served_tons: demand, unmet_tons: 0, fulfillment_pct: 100, open_warehouses: 2,
      new_warehouses_opened: investment > 0 ? 1 : 0, existing_warehouses_closed: 0, investment_usd: investment,
      weighted_avg_outbound_miles: 300, demand_within_service_radius_pct: 80, weighted_avg_transit_days: 1.1,
      avg_warehouse_utilization_pct: 70, logistics_cost_per_ton_usd: total / demand,
    },
  };
}

describe("compareScenarios", () => {
  it("computes savings, payback, NPV and ROI against the baseline", () => {
    const base = run("base", "BASELINE", 10_000_000, 0, 0);
    // operating cost 8.5M + 0.5M annualised capex; investment 5M → savings 1.5M/yr
    const exp = run("exp", "OPTIMIZED_EXPANSION", 9_000_000, 500_000, 5_000_000);
    const { rows, baselineScenarioId } = compareScenarios([base, exp]);
    expect(baselineScenarioId).toBe("base");
    const v = rows[1].vsBaseline!;
    expect(v.comparable).toBe(true);
    expect(v.annualOperatingSavingsUsd).toBeCloseTo(1_500_000);
    expect(v.incrementalInvestmentUsd).toBe(5_000_000);
    expect(v.paybackYears).toBeCloseTo(5_000_000 / 1_500_000);
    expect(v.npvUsd).toBeCloseTo(npv(5_000_000, 1_500_000, 8, 10));
    expect(v.roiPct).toBeCloseTo(((1_500_000 * 10 - 5_000_000) / 5_000_000) * 100);
    expect(rows[0].vsBaseline).toBeNull();
  });

  it("refuses financials when demand bases differ", () => {
    const { rows } = compareScenarios([run("base", "BASELINE", 10e6, 0, 0), run("growth", "DEMAND_GROWTH", 11e6, 0, 0, 1150)]);
    expect(rows[1].vsBaseline!.comparable).toBe(false);
    expect(rows[1].vsBaseline!.reason).toMatch(/demand basis/);
    expect(rows[1].vsBaseline!.totalCostDeltaUsd).toBeCloseTo(1e6);
  });

  it("reports no-ROI when there is no investment", () => {
    const { rows } = compareScenarios([run("base", "BASELINE", 10e6, 0, 0), run("fr", "FREIGHT_INFLATION", 11e6, 0, 0)]);
    expect(rows[1].vsBaseline!.roiPct).toBeNull();
    expect(rows[1].vsBaseline!.annualOperatingSavingsUsd).toBeCloseTo(-1e6);
  });

  it("handles scenarios without results", () => {
    const missing = { ...run("x", "CUSTOM", 0, 0, 0), costBreakdown: null, kpis: null, runId: null };
    const { rows } = compareScenarios([run("base", "BASELINE", 10e6, 0, 0), missing]);
    expect(rows[1].hasResult).toBe(false);
    expect(rows[1].vsBaseline!.comparable).toBe(false);
  });

  it("npv discounts correctly", () => {
    expect(npv(100, 0, 8, 5)).toBe(-100);
    expect(npv(0, 100, 0, 3)).toBeCloseTo(300);
    expect(npv(0, 110, 10, 1)).toBeCloseTo(100);
  });
});
