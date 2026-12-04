import { z } from "zod";

/**
 * Typed scenario parameters. Persisted one row per key in ScenarioParameter;
 * missing keys take these defaults, so adding a parameter never breaks old
 * scenarios.
 */
export const scenarioParametersSchema = z.object({
  /** Demand basis for the optimization model. */
  demandSource: z.enum(["HISTORICAL_12M", "FORECAST"]).default("HISTORICAL_12M"),
  /** ForecastRun to use when demandSource = FORECAST (customer × product level). */
  forecastRunId: z.string().nullable().default(null),
  /** Uplift applied on top of the demand basis (%). */
  demandGrowthPct: z.number().min(-90).max(500).default(0),
  /** Multiplier on all freight rates (1.25 = +25% freight inflation). */
  freightMultiplier: z.number().positive().max(10).default(1),
  /** Global multiplier on warehouse throughput capacities. */
  capacityMultiplier: z.number().positive().max(10).default(1),
  /** Per-facility capacity multipliers, keyed by facility code. */
  facilityCapacityOverrides: z.record(z.string(), z.number().min(0).max(10)).default({}),
  /** Per-facility fixed-cost multipliers, keyed by facility code. */
  facilityCostOverrides: z.record(z.string(), z.number().min(0).max(10)).default({}),
  /** Candidate warehouses the optimizer may open. null = all candidates; [] = none. */
  candidateCodes: z.array(z.string()).nullable().default(null),
  forceOpenCodes: z.array(z.string()).default([]),
  forceClosedCodes: z.array(z.string()).default([]),
  allowClosingExisting: z.boolean().default(false),
  maxNewWarehouses: z.number().int().min(0).nullable().default(null),
  capitalBudgetUsd: z.number().min(0).nullable().default(null),
  allowUnmetDemand: z.boolean().default(true),
  unmetPenaltyPerTonUsd: z.number().min(0).default(1500),
  serviceRadiusMiles: z.number().positive().max(3000).default(500),
  minServiceLevelPct: z.number().min(0).max(100).nullable().default(null),
  maxLaneDistanceMiles: z.number().positive().nullable().default(null),
  inventoryCarryingRatePct: z.number().min(0).max(100).default(22),
  daysOfCover: z.number().min(0).max(365).default(21),
  capexAmortizationYears: z.number().positive().max(50).default(10),
  circuityFactor: z.number().min(1).max(2).default(1.17),
  /** Financial evaluation (scenario comparison). */
  discountRatePct: z.number().min(0).max(50).default(8),
  analysisHorizonYears: z.number().int().min(1).max(30).default(10),
  solverTimeLimitSeconds: z.number().positive().max(600).default(60),
  relativeMipGap: z.number().min(0).max(0.5).default(0.0001),
});

export type ScenarioParameters = z.infer<typeof scenarioParametersSchema>;
export const PARAMETER_KEYS = Object.keys(scenarioParametersSchema.shape) as (keyof ScenarioParameters)[];

export const DEFAULT_PARAMETERS: ScenarioParameters = scenarioParametersSchema.parse({});

export const scenarioTypeSchema = z.enum([
  "BASELINE",
  "NEW_WAREHOUSE",
  "DEMAND_GROWTH",
  "FREIGHT_INFLATION",
  "CAPACITY_REDUCTION",
  "OPTIMIZED_EXPANSION",
  "CUSTOM",
]);

export const scenarioCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(2000).optional().nullable(),
  type: scenarioTypeSchema.default("CUSTOM"),
  parameters: scenarioParametersSchema.partial().default({}),
  copyFromScenarioId: z.string().optional(),
});
export type ScenarioCreate = z.infer<typeof scenarioCreateSchema>;

export const scenarioUpdateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(2000).optional().nullable(),
  type: scenarioTypeSchema.optional(),
  status: z.enum(["DRAFT", "READY", "ARCHIVED"]).optional(),
  parameters: scenarioParametersSchema.partial().optional(),
});

export const compareSchema = z.object({
  scenarioIds: z.array(z.string()).min(1).max(8),
  baselineScenarioId: z.string().optional(),
});

/** Merge stored rows over defaults; invalid stored values are reported, not thrown. */
export function rowsToParameters(rows: { key: string; value: unknown }[]): {
  parameters: ScenarioParameters;
  issues: string[];
} {
  const raw: Record<string, unknown> = {};
  const issues: string[] = [];
  for (const r of rows) {
    if ((PARAMETER_KEYS as string[]).includes(r.key)) raw[r.key] = r.value;
    else issues.push(`Unknown parameter "${r.key}" ignored`);
  }
  const parsed = scenarioParametersSchema.safeParse(raw);
  if (parsed.success) return { parameters: parsed.data, issues };
  // Fall back key-by-key so one bad value does not discard the rest.
  const params: Record<string, unknown> = { ...DEFAULT_PARAMETERS };
  for (const key of PARAMETER_KEYS) {
    if (!(key in raw)) continue;
    const r = scenarioParametersSchema.shape[key].safeParse(raw[key]);
    if (r.success) params[key] = r.data;
    else issues.push(`Invalid value for "${key}" — default used`);
  }
  return { parameters: params as ScenarioParameters, issues };
}

export function parametersToRows(params: Partial<ScenarioParameters>): { key: string; value: unknown }[] {
  return Object.entries(params)
    .filter(([, v]) => v !== undefined)
    .map(([key, value]) => ({ key, value }));
}
