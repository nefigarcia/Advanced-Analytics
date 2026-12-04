import "server-only";
import { prisma } from "../prisma";
import type { ScenarioParameters } from "../validations/scenario";
import type { DemandMatrix, MasterData, MasterFacility, RateInput } from "./optimization-payload";

export type MasterDataWithIds = MasterData & {
  facilityIdByCode: Map<string, string>;
  customerIdByCode: Map<string, string>;
  productIdBySku: Map<string, string>;
};

function addMonthsUtc(d: Date, months: number): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
}

/** Master data effective at `asOf` (latest effective-dated cost/capacity/rate). */
export async function loadMasterData(asOf = new Date()): Promise<MasterDataWithIds> {
  const [facilities, products, customers, defaultRates, lanes] = await Promise.all([
    prisma.facility.findMany({
      include: {
        facilityType: true,
        costs: { where: { effectiveFrom: { lte: asOf } }, orderBy: { effectiveFrom: "desc" }, take: 1 },
        capacities: { where: { effectiveFrom: { lte: asOf } }, orderBy: { effectiveFrom: "desc" }, include: { product: true } },
        products: { include: { product: true } },
      },
      orderBy: { code: "asc" },
    }),
    prisma.product.findMany({ orderBy: { sku: "asc" } }),
    prisma.customerLocation.findMany({ orderBy: { code: "asc" } }),
    prisma.freightRate.findMany({
      where: {
        laneId: null,
        mode: "TRUCK_FTL",
        effectiveFrom: { lte: asOf },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: asOf } }],
      },
      orderBy: { effectiveFrom: "desc" },
    }),
    prisma.transportationLane.findMany({
      include: {
        originFacility: true,
        destinationFacility: true,
        destinationCustomer: true,
        freightRates: {
          where: { effectiveFrom: { lte: asOf }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: asOf } }] },
          orderBy: { effectiveFrom: "desc" },
          take: 1,
        },
      },
    }),
  ]);

  const toRate = (r: { ratePerTonMileUsd: number; fixedPerTonUsd: number; fuelSurchargePct: number }): RateInput => ({
    rate_per_ton_mile_usd: r.ratePerTonMileUsd,
    fixed_per_ton_usd: r.fixedPerTonUsd,
    fuel_surcharge_pct: r.fuelSurchargePct,
  });
  const inbound = defaultRates.find((r) => r.legType === "INBOUND");
  const outbound = defaultRates.find((r) => r.legType === "OUTBOUND");
  if (!inbound || !outbound) {
    throw new Error("Default INBOUND and OUTBOUND TRUCK_FTL freight rates are required (run `npm run db:seed`).");
  }

  const mf: MasterFacility[] = facilities.map((f) => {
    const total = f.capacities.find((c) => c.productId === null);
    const productCapacities: Record<string, number> = {};
    for (const c of f.capacities) {
      if (c.product && !(c.product.sku in productCapacities)) productCapacities[c.product.sku] = c.throughputTonsPerYear;
    }
    const cost = f.costs[0];
    return {
      code: f.code,
      name: f.name,
      isProduction: f.facilityType.isProduction,
      isDistribution: f.facilityType.isDistribution,
      status: f.status,
      latitude: f.latitude,
      longitude: f.longitude,
      mustRemainOpen: f.mustRemainOpen,
      products: f.products.map((p) => p.product.sku).sort(),
      cost: cost
        ? {
            fixedAnnualCostUsd: cost.fixedAnnualCostUsd,
            handlingCostPerTonUsd: cost.handlingCostPerTonUsd,
            openingCapexUsd: cost.openingCapexUsd,
            closingCostUsd: cost.closingCostUsd,
          }
        : null,
      capacity: total ? { throughputTonsPerYear: total.throughputTonsPerYear, storageTons: total.storageTons } : null,
      productCapacities,
    };
  });

  const laneRules: MasterData["laneRules"] = lanes
    .map((l) => {
      const dest = l.legType === "INBOUND" ? l.destinationFacility?.code : l.destinationCustomer?.code;
      if (!dest) return null;
      const rate = l.freightRates[0];
      return {
        leg: l.legType,
        origin_code: l.originFacility.code,
        destination_code: dest,
        allowed: l.isAllowed,
        rate: rate ? toRate(rate) : null,
        distance_miles_override: l.distanceMilesOverride,
        transit_days_override: l.transitDaysOverride,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  return {
    facilities: mf,
    products: products.map((p) => ({ sku: p.sku, unitValueUsdPerTon: p.unitValueUsdPerTon })),
    customers: customers.map((c) => ({ code: c.code, latitude: c.latitude, longitude: c.longitude })),
    rates: { inbound: toRate(inbound), outbound: toRate(outbound) },
    laneRules,
    facilityIdByCode: new Map(facilities.map((f) => [f.code, f.id])),
    customerIdByCode: new Map(customers.map((c) => [c.code, c.id])),
    productIdBySku: new Map(products.map((p) => [p.sku, p.id])),
  };
}

export type DemandBasis = {
  matrix: DemandMatrix;
  description: string;
  periodFrom: string | null;
  periodTo: string | null;
  warnings: string[];
};

/** Most recent 12 months of history, tons per customer × SKU. */
export async function loadHistoricalDemand(): Promise<DemandBasis> {
  const latest = await prisma.demand.aggregate({ _max: { periodStart: true }, _min: { periodStart: true } });
  const maxP = latest._max.periodStart;
  if (!maxP) return { matrix: {}, description: "No demand history", periodFrom: null, periodTo: null, warnings: ["No demand history loaded."] };
  const from = addMonthsUtc(maxP, -11);
  const warnings: string[] = [];
  if (latest._min.periodStart && latest._min.periodStart > from) {
    warnings.push("Less than 12 months of demand history: annual demand is understated.");
  }
  const [groups, customers, products] = await Promise.all([
    prisma.demand.groupBy({
      by: ["customerLocationId", "productId"],
      where: { periodStart: { gte: from, lte: maxP } },
      _sum: { quantityTons: true },
    }),
    prisma.customerLocation.findMany({ select: { id: true, code: true } }),
    prisma.product.findMany({ select: { id: true, sku: true } }),
  ]);
  const cc = new Map(customers.map((c) => [c.id, c.code]));
  const pc = new Map(products.map((p) => [p.id, p.sku]));
  const matrix: DemandMatrix = {};
  for (const g of groups) {
    const c = cc.get(g.customerLocationId)!;
    const s = pc.get(g.productId)!;
    (matrix[c] ??= {})[s] = g._sum.quantityTons ?? 0;
  }
  const iso = (d: Date) => d.toISOString().slice(0, 7);
  return {
    matrix,
    description: `Historical demand ${iso(from)} – ${iso(maxP)} (12 months)`,
    periodFrom: iso(from),
    periodTo: iso(maxP),
    warnings,
  };
}

/** Next 12 months of a successful customer × product forecast run. */
export async function loadForecastDemand(forecastRunId: string): Promise<DemandBasis> {
  const run = await prisma.forecastRun.findUnique({ where: { id: forecastRunId } });
  if (!run) throw new Error(`Forecast run ${forecastRunId} not found`);
  if (run.status !== "SUCCEEDED") throw new Error(`Forecast run ${forecastRunId} is ${run.status}, not SUCCEEDED`);
  const params = run.parameters as { level?: string };
  if (params.level && params.level !== "customer_product") {
    throw new Error("Only customer × product forecasts can drive the optimization model.");
  }
  const first = await prisma.forecastResult.findFirst({ where: { runId: run.id }, orderBy: { periodStart: "asc" } });
  if (!first) throw new Error("Forecast run has no results");
  const months = Math.min(12, run.horizonMonths);
  const until = addMonthsUtc(first.periodStart, months);
  const groups = await prisma.forecastResult.groupBy({
    by: ["customerCode", "productSku"],
    where: { runId: run.id, periodStart: { lt: until } },
    _sum: { forecastTons: true },
  });
  const scale = 12 / months;
  const matrix: DemandMatrix = {};
  for (const g of groups) (matrix[g.customerCode] ??= {})[g.productSku] = (g._sum.forecastTons ?? 0) * scale;
  const warnings = months < 12 ? [`Forecast horizon ${months} months annualised ×${scale.toFixed(2)}.`] : [];
  const iso = (d: Date) => d.toISOString().slice(0, 7);
  return {
    matrix,
    description: `Forecast run ${run.name ?? run.id} (${run.method}), ${iso(first.periodStart)} + ${months} months`,
    periodFrom: iso(first.periodStart),
    periodTo: iso(addMonthsUtc(first.periodStart, months - 1)),
    warnings,
  };
}

export async function loadDemandBasis(p: ScenarioParameters): Promise<DemandBasis> {
  if (p.demandSource === "FORECAST") {
    if (!p.forecastRunId) throw new Error("demandSource is FORECAST but no forecastRunId is set");
    return loadForecastDemand(p.forecastRunId);
  }
  return loadHistoricalDemand();
}
