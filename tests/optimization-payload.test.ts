import { describe, expect, it } from "vitest";
import { buildOptimizationPayload, stableStringify, type MasterData } from "@/lib/services/optimization-payload";
import { DEFAULT_PARAMETERS, type ScenarioParameters } from "@/lib/validations/scenario";

const rate = { rate_per_ton_mile_usd: 0.1, fixed_per_ton_usd: 5, fuel_surcharge_pct: 10 };
const master: MasterData = {
  products: [{ sku: "A", unitValueUsdPerTon: 1000 }, { sku: "B", unitValueUsdPerTon: 2000 }],
  customers: [
    { code: "C1", latitude: 40, longitude: -75 },
    { code: "C2", latitude: 34, longitude: -118 },
  ],
  rates: { inbound: rate, outbound: rate },
  laneRules: [],
  facilities: [
    { code: "P1", name: "Plant", isProduction: true, isDistribution: false, status: "EXISTING", latitude: 41, longitude: -88, mustRemainOpen: true, products: ["A", "B"], cost: null, capacity: { throughputTonsPerYear: 1000, storageTons: null }, productCapacities: { A: 600 } },
    { code: "DC1", name: "DC 1", isProduction: false, isDistribution: true, status: "EXISTING", latitude: 40, longitude: -74, mustRemainOpen: true, products: ["A", "B"], cost: { fixedAnnualCostUsd: 100, handlingCostPerTonUsd: 2, openingCapexUsd: 0, closingCostUsd: 50 }, capacity: { throughputTonsPerYear: 500, storageTons: 40 }, productCapacities: {} },
    { code: "CW1", name: "Cand 1", isProduction: false, isDistribution: true, status: "CANDIDATE", latitude: 34, longitude: -117, mustRemainOpen: false, products: ["A"], cost: { fixedAnnualCostUsd: 80, handlingCostPerTonUsd: 2, openingCapexUsd: 900, closingCostUsd: 0 }, capacity: { throughputTonsPerYear: 300, storageTons: null }, productCapacities: {} },
    { code: "CW2", name: "Cand 2", isProduction: false, isDistribution: true, status: "CANDIDATE", latitude: 33, longitude: -112, mustRemainOpen: false, products: ["A"], cost: { fixedAnnualCostUsd: 80, handlingCostPerTonUsd: 2, openingCapexUsd: 900, closingCostUsd: 0 }, capacity: { throughputTonsPerYear: 300, storageTons: null }, productCapacities: {} },
    { code: "DC-X", name: "No cost", isProduction: false, isDistribution: true, status: "EXISTING", latitude: 30, longitude: -90, mustRemainOpen: false, products: ["A"], cost: null, capacity: null, productCapacities: {} },
  ],
};
const demand = { C1: { A: 100, B: 50 }, C2: { A: 200, ZZZ: 5 } };
const p = (over: Partial<ScenarioParameters> = {}): ScenarioParameters => ({ ...DEFAULT_PARAMETERS, ...over });

describe("buildOptimizationPayload", () => {
  it("maps plants, warehouses and customers", () => {
    const { payload, warnings } = buildOptimizationPayload(master, demand, p());
    expect(payload.plants).toHaveLength(1);
    expect(payload.plants[0].production_capacity_tons).toEqual({ A: 600 });
    expect(payload.warehouses.map((w) => w.code)).toEqual(["DC1", "CW1", "CW2"]);
    expect(payload.customers).toHaveLength(2);
    expect(payload.customers[1].demand_tons).toEqual({ A: 200 });
    expect(warnings.some((w) => w.includes("DC-X"))).toBe(true);
    expect(warnings.some((w) => w.includes("ZZZ"))).toBe(true);
  });

  it("applies demand growth, freight and capacity multipliers", () => {
    const { payload } = buildOptimizationPayload(master, demand, p({ demandGrowthPct: 10, freightMultiplier: 1.3, capacityMultiplier: 0.5, facilityCapacityOverrides: { DC1: 0.8 } }));
    expect(payload.customers[0].demand_tons.A).toBeCloseTo(110);
    expect(payload.settings.freight_multiplier).toBe(1.3);
    const dc1 = payload.warehouses.find((w) => w.code === "DC1")!;
    expect(dc1.throughput_capacity_tons).toBeCloseTo(500 * 0.5 * 0.8);
    expect(dc1.storage_capacity_tons).toBeCloseTo(40 * 0.5 * 0.8);
  });

  it("restricts candidates and handles forcing", () => {
    const none = buildOptimizationPayload(master, demand, p({ candidateCodes: [] })).payload;
    expect(none.warehouses.filter((w) => w.status === "CANDIDATE").every((w) => w.force_closed)).toBe(true);
    const one = buildOptimizationPayload(master, demand, p({ candidateCodes: ["CW1"], forceOpenCodes: ["CW2"] })).payload;
    expect(one.warehouses.find((w) => w.code === "CW1")!.force_closed).toBe(false);
    expect(one.warehouses.find((w) => w.code === "CW2")!.force_open).toBe(true);
    expect(one.warehouses.find((w) => w.code === "CW2")!.force_closed).toBe(false);
  });

  it("never force-closes a must-remain-open site and reports conflicts", () => {
    const { payload, warnings } = buildOptimizationPayload(master, demand, p({ forceClosedCodes: ["DC1", "NOPE"] }));
    expect(payload.warehouses.find((w) => w.code === "DC1")!.force_closed).toBe(false);
    expect(warnings.some((w) => w.includes("must-remain-open"))).toBe(true);
    expect(warnings.some((w) => w.includes("NOPE"))).toBe(true);
  });

  it("only candidates carry capex and only existing sites carry closing cost", () => {
    const { payload } = buildOptimizationPayload(master, demand, p());
    expect(payload.warehouses.find((w) => w.code === "DC1")!.opening_capex_usd).toBe(0);
    expect(payload.warehouses.find((w) => w.code === "DC1")!.closing_cost_usd).toBe(50);
    expect(payload.warehouses.find((w) => w.code === "CW1")!.closing_cost_usd).toBe(0);
  });

  it("cost changes flow into the payload (and therefore the input hash)", () => {
    const a = buildOptimizationPayload(master, demand, p()).payload;
    const b = buildOptimizationPayload(master, demand, p({ facilityCostOverrides: { CW1: 2 } })).payload;
    expect(b.warehouses.find((w) => w.code === "CW1")!.fixed_annual_cost_usd).toBe(160);
    expect(stableStringify(a)).not.toEqual(stableStringify(b));
  });
});

describe("stableStringify", () => {
  it("is key-order independent", () => {
    expect(stableStringify({ b: 1, a: [1, { y: 2, x: 1 }] })).toBe(stableStringify({ a: [1, { x: 1, y: 2 }], b: 1 }));
  });
});
