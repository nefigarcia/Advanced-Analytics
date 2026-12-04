import { describe, expect, it } from "vitest";
import { buildSeries } from "@/lib/services/forecast-series";
import { mapDemandRows, parseODataMetadata, parsePeriod, validateMappingAgainstMetadata, demandMappingSchema } from "@/lib/sap/mapping";
import { simulationParametersSchema } from "@/lib/validations/compute";
import { DEFAULT_PARAMETERS, parametersToRows, rowsToParameters, scenarioCreateSchema } from "@/lib/validations/scenario";
import { CUSTOMERS, PRODUCTS, TARGET_ANNUAL_TONS, generateDemand, historyEnd } from "@/prisma/synthetic-data";

describe("scenario parameters", () => {
  it("round-trips through parameter rows", () => {
    const p = { ...DEFAULT_PARAMETERS, demandGrowthPct: 12, candidateCodes: ["CW-PHX"], facilityCapacityOverrides: { "DC-ATL": 0.6 } };
    const { parameters, issues } = rowsToParameters(parametersToRows(p));
    expect(parameters).toEqual(p);
    expect(issues).toEqual([]);
  });

  it("falls back per key on invalid stored values and flags unknown keys", () => {
    const { parameters, issues } = rowsToParameters([
      { key: "freightMultiplier", value: -3 },
      { key: "demandGrowthPct", value: 5 },
      { key: "legacyKey", value: 1 },
    ]);
    expect(parameters.freightMultiplier).toBe(1);
    expect(parameters.demandGrowthPct).toBe(5);
    expect(issues).toHaveLength(2);
  });

  it("rejects invalid scenario input", () => {
    expect(scenarioCreateSchema.safeParse({ name: "x" }).success).toBe(false);
    expect(scenarioCreateSchema.safeParse({ name: "Valid", parameters: { capacityMultiplier: 0 } }).success).toBe(false);
    expect(scenarioCreateSchema.parse({ name: "Valid" }).type).toBe("CUSTOM");
  });
});

describe("simulation parameter validation", () => {
  it("requires warm-up shorter than horizon", () => {
    expect(simulationParametersSchema.safeParse({ horizon_days: 2, warmup_days: 3 }).success).toBe(false);
    expect(simulationParametersSchema.parse({}).dock_doors).toBe(6);
  });
});

describe("buildSeries", () => {
  const rows = [
    { customerCode: "C1", sku: "A", period: "2026-01", tons: 1 },
    { customerCode: "C1", sku: "A", period: "2026-03", tons: 3 },
    { customerCode: "C2", sku: "A", period: "2026-02", tons: 2 },
    { customerCode: "C2", sku: "B", period: "2026-03", tons: 4 },
  ];
  it("zero-fills gaps on a common calendar", () => {
    const s = buildSeries(rows, "customer_product");
    expect(s.find((x) => x.key === "C1|A")!.values).toEqual([1, 0, 3]);
    expect(s.every((x) => x.start === "2026-01" && x.values.length === 3)).toBe(true);
  });
  it("aggregates by level", () => {
    expect(buildSeries(rows, "total")[0].values).toEqual([1, 2, 7]);
    expect(buildSeries(rows, "product").map((x) => x.key)).toEqual(["ALL|A", "ALL|B"]);
  });
});

describe("SAP mapping", () => {
  const xml = `<edmx:Edmx><Schema Namespace="ns"><EntityType Name="BillingType"><Property Name="SoldToParty" Type="Edm.String"/><Property Name="Material" Type="Edm.String"/><Property Name="BillingDate" Type="Edm.Date"/><Property Name="Qty" Type="Edm.Decimal" Nullable="false"/><Property Name="Unit" Type="Edm.String"/></EntityType><EntityContainer><EntitySet Name="Billing" EntityType="ns.BillingType"/></EntityContainer></Schema></edmx:Edmx>`;
  const meta = parseODataMetadata(xml);
  const mapping = demandMappingSchema.parse({
    entitySet: "Billing",
    fields: { customerCode: "SoldToParty", sku: "Material", period: "BillingDate", quantity: "Qty", unit: "Unit" },
    unitFactors: { TO: 1, KG: 0.001 },
    customerCodeMap: { "0001000": "CUS-NYC" },
  });

  it("parses $metadata", () => {
    expect(meta.entitySets).toEqual([{ name: "Billing", entityType: "ns.BillingType" }]);
    expect(meta.entities[0].properties.map((p) => p.name)).toContain("Qty");
    expect(meta.requiresParameters).toBe(false);
  });

  it("validates mappings against metadata", () => {
    expect(validateMappingAgainstMetadata(mapping, meta)).toEqual([]);
    const bad = { ...mapping, fields: { ...mapping.fields, quantity: "Nope" } };
    expect(validateMappingAgainstMetadata(bad, meta)[0]).toMatch(/Nope/);
  });

  it("maps, converts units, aggregates and rejects unknowns", () => {
    const { rows, rejected } = mapDemandRows(
      [
        { SoldToParty: "0001000", Material: "TPO-MEM", BillingDate: "2026-05-03", Qty: 2, Unit: "TO" },
        { SoldToParty: "0001000", Material: "TPO-MEM", BillingDate: "20260520", Qty: 500, Unit: "KG" },
        { SoldToParty: "999", Material: "TPO-MEM", BillingDate: "2026-05-01", Qty: 1, Unit: "TO" },
        { SoldToParty: "0001000", Material: "TPO-MEM", BillingDate: "2026-05-01", Qty: 1, Unit: "LB" },
      ],
      mapping,
      { customers: new Set(["CUS-NYC"]), skus: new Set(["TPO-MEM"]) },
    );
    expect(rows).toEqual([{ customerCode: "CUS-NYC", sku: "TPO-MEM", period: "2026-05", tons: 2.5 }]);
    expect(rejected.map((r) => r.reason).sort()).toEqual(['no unit factor for "LB"', "unknown customer code"]);
  });

  it("parses period formats", () => {
    expect(parsePeriod("2026-07-15")).toBe("2026-07");
    expect(parsePeriod("202607")).toBe("2026-07");
    expect(parsePeriod("/Date(1782864000000)/")).toBe("2026-07");
    expect(parsePeriod("junk")).toBeNull();
  });
});

describe("synthetic data", () => {
  it("is deterministic and calibrated", () => {
    const now = new Date("2026-12-02T00:00:00Z");
    const a = generateDemand(now);
    const b = generateDemand(now);
    expect(a).toEqual(b);
    expect(a).toHaveLength(CUSTOMERS.length * PRODUCTS.length * 36);
    const end = historyEnd(now);
    expect(end).toEqual({ year: 2026, month0: 10 });
    const last12 = a.filter((d) => d.year * 12 + d.month0 > end.year * 12 + end.month0 - 12).reduce((s, d) => s + d.tons, 0);
    expect(last12).toBeCloseTo(TARGET_ANNUAL_TONS, -1);
  });
});
