/**
 * Typed contracts for the Python compute API. Request types mirror the
 * Pydantic models in backend/app/schemas; responses are validated with zod at
 * the boundary so malformed compute output never reaches the database.
 * Field names are snake_case on purpose — they are the wire format.
 */
import { z } from "zod";

// ---------------------------------------------------------------- optimization
export const freightRateSchema = z.object({
  rate_per_ton_mile_usd: z.number().min(0),
  fixed_per_ton_usd: z.number().min(0).default(0),
  fuel_surcharge_pct: z.number().min(0).max(200).default(0),
});

export type OptimizationRequest = {
  request_id?: string;
  products: { sku: string; unit_value_usd_per_ton: number }[];
  plants: {
    code: string;
    latitude: number;
    longitude: number;
    products: string[];
    production_capacity_tons: Record<string, number>;
    total_capacity_tons: number | null;
  }[];
  warehouses: {
    code: string;
    name: string;
    latitude: number;
    longitude: number;
    status: "EXISTING" | "CANDIDATE";
    must_remain_open: boolean;
    force_open: boolean;
    force_closed: boolean;
    fixed_annual_cost_usd: number;
    handling_cost_per_ton_usd: number;
    opening_capex_usd: number;
    closing_cost_usd: number;
    throughput_capacity_tons: number;
    storage_capacity_tons: number | null;
    products: string[];
  }[];
  customers: { code: string; latitude: number; longitude: number; demand_tons: Record<string, number> }[];
  default_rates: { inbound: z.input<typeof freightRateSchema>; outbound: z.input<typeof freightRateSchema> };
  lane_rules: {
    leg: "INBOUND" | "OUTBOUND";
    origin_code: string;
    destination_code: string;
    allowed: boolean;
    rate?: z.input<typeof freightRateSchema> | null;
    distance_miles_override?: number | null;
    transit_days_override?: number | null;
  }[];
  settings: {
    allow_unmet_demand: boolean;
    unmet_penalty_per_ton_usd: number;
    allow_closing_existing: boolean;
    max_new_warehouses: number | null;
    capital_budget_usd: number | null;
    max_lane_distance_miles: number | null;
    service_radius_miles: number;
    min_service_level_pct: number | null;
    inventory_carrying_rate_pct: number;
    days_of_cover: number;
    capex_amortization_years: number;
    freight_multiplier: number;
    circuity_factor: number;
    truck_miles_per_day: number;
    time_limit_seconds: number;
    relative_mip_gap: number;
    solver: "SCIP" | "CBC";
  };
};

const meta = z.object({ compute_version: z.string(), runtime_ms: z.number(), units: z.record(z.string(), z.string()) });

export const facilityResultSchema = z.object({
  code: z.string(),
  name: z.string().nullable(),
  status: z.enum(["EXISTING", "CANDIDATE"]),
  is_open: z.boolean(),
  newly_opened: z.boolean(),
  closed: z.boolean(),
  throughput_tons: z.number(),
  capacity_tons: z.number(),
  utilization_pct: z.number(),
  storage_required_tons: z.number(),
  storage_capacity_tons: z.number().nullable(),
  storage_utilization_pct: z.number().nullable(),
  customers_served: z.number(),
  fixed_cost_usd: z.number(),
  annualized_capex_usd: z.number(),
  closing_cost_annualized_usd: z.number(),
  handling_cost_usd: z.number(),
  inventory_carrying_cost_usd: z.number(),
  outbound_transport_cost_usd: z.number(),
  inbound_transport_cost_usd: z.number(),
  capex_usd: z.number(),
});
export type FacilityResult = z.infer<typeof facilityResultSchema>;

export const costBreakdownSchema = z.object({
  fixed_facility_usd: z.number(),
  annualized_capex_usd: z.number(),
  annualized_closing_usd: z.number(),
  inbound_transport_usd: z.number(),
  outbound_transport_usd: z.number(),
  handling_usd: z.number(),
  inventory_carrying_usd: z.number(),
  unmet_demand_penalty_usd: z.number(),
  total_usd: z.number(),
});
export type CostBreakdown = z.infer<typeof costBreakdownSchema>;

export const kpisSchema = z.object({
  total_demand_tons: z.number(),
  served_tons: z.number(),
  unmet_tons: z.number(),
  fulfillment_pct: z.number(),
  open_warehouses: z.number(),
  new_warehouses_opened: z.number(),
  existing_warehouses_closed: z.number(),
  investment_usd: z.number(),
  weighted_avg_outbound_miles: z.number(),
  demand_within_service_radius_pct: z.number(),
  weighted_avg_transit_days: z.number(),
  avg_warehouse_utilization_pct: z.number(),
  logistics_cost_per_ton_usd: z.number(),
});
export type OptimizationKpis = z.infer<typeof kpisSchema>;

export const optimizationResponseSchema = z.object({
  request_id: z.string().nullable(),
  solver_status: z.enum(["OPTIMAL", "FEASIBLE", "INFEASIBLE", "UNBOUNDED", "ABNORMAL", "MODEL_INVALID", "NOT_SOLVED"]),
  solver_name: z.string(),
  is_optimal: z.boolean(),
  has_solution: z.boolean(),
  objective_value_usd: z.number().nullable(),
  best_bound_usd: z.number().nullable(),
  relative_gap: z.number().nullable(),
  solve_time_ms: z.number(),
  model_stats: z.object({
    variables: z.number(),
    binary_variables: z.number(),
    constraints: z.number(),
    outbound_arcs: z.number(),
    inbound_arcs: z.number(),
  }),
  cost_breakdown: costBreakdownSchema.nullable(),
  kpis: kpisSchema.nullable(),
  facilities: z.array(facilityResultSchema),
  flows: z.array(
    z.object({
      leg: z.enum(["INBOUND", "OUTBOUND"]),
      origin_code: z.string(),
      destination_code: z.string(),
      sku: z.string(),
      tons: z.number(),
      distance_miles: z.number(),
      transit_days: z.number(),
      cost_per_ton_usd: z.number(),
      transport_cost_usd: z.number(),
    }),
  ),
  unmet_demand: z.array(z.object({ customer_code: z.string(), sku: z.string(), tons: z.number() })),
  warnings: z.array(z.string()),
  meta,
});
export type OptimizationResponse = z.infer<typeof optimizationResponseSchema>;

// ---------------------------------------------------------------- simulation
export const simulationParametersSchema = z
  .object({
    horizon_days: z.number().positive().max(120).default(20),
    warmup_days: z.number().min(0).max(30).default(2),
    operating_hours_per_day: z.number().positive().max(24).default(16),
    dock_doors: z.number().int().min(1).max(200).default(6),
    forklifts: z.number().int().min(1).max(500).default(4),
    pickers: z.number().int().min(1).max(1000).default(4),
    inbound_trucks_per_day: z.number().min(0).max(2000).default(30),
    pallets_per_inbound_truck: z.number().positive().max(60).default(22),
    unload_minutes_per_pallet: z.number().positive().max(60).default(2.2),
    dock_setup_minutes: z.number().min(0).max(240).default(12),
    orders_per_day: z.number().min(0).max(5000).default(36),
    lines_per_order_mean: z.number().positive().max(500).default(8),
    pick_minutes_per_line: z.number().positive().max(240).default(9),
    pallets_per_order_mean: z.number().positive().max(60).default(18),
    load_minutes_per_pallet: z.number().positive().max(60).default(2.0),
    enable_breakdowns: z.boolean().default(true),
    forklift_mtbf_hours: z.number().positive().max(10000).default(80),
    forklift_mttr_hours: z.number().positive().max(500).default(3),
    processing_time_cv: z.number().min(0).max(2).default(0.3),
    order_sla_hours: z.number().positive().max(720).default(24),
    truck_turnaround_target_minutes: z.number().positive().max(2880).default(120),
  })
  .refine((p) => p.warmup_days < p.horizon_days, { message: "warmup_days must be smaller than horizon_days" });
export type SimulationParameters = z.infer<typeof simulationParametersSchema>;

export const simulationRunInputSchema = z.object({
  name: z.string().max(120).optional(),
  facilityCode: z.string().optional().nullable(),
  parameters: simulationParametersSchema,
  replications: z.number().int().min(1).max(200).default(10),
  baseSeed: z.number().int().min(0).max(2 ** 31 - 1).default(12345),
  confidenceLevel: z.number().gt(0.5).lt(1).default(0.95),
});
export type SimulationRunInput = z.infer<typeof simulationRunInputSchema>;

const metricSummary = z.object({
  mean: z.number().nullable(),
  std: z.number().nullable(),
  ci_low: z.number().nullable(),
  ci_high: z.number().nullable(),
  min: z.number().nullable(),
  max: z.number().nullable(),
  n: z.number(),
});
export type MetricSummary = z.infer<typeof metricSummary>;

export const simulationResponseSchema = z.object({
  request_id: z.string().nullable(),
  replications: z.array(
    z.object({
      replication: z.number(),
      seed: z.number(),
      metrics: z.record(z.string(), z.number().nullable()),
      events_processed: z.number(),
    }),
  ),
  summary: z.record(z.string(), metricSummary),
  metric_units: z.record(z.string(), z.string()),
  bottleneck: z.string().nullable(),
  time_series: z.array(
    z.object({
      hour: z.number(),
      dock_queue: z.number(),
      docks_in_use: z.number(),
      forklifts_working: z.number(),
      forklifts_down: z.number(),
      pick_queue: z.number(),
      orders_in_system: z.number(),
    }),
  ),
  confidence_level: z.number(),
  warnings: z.array(z.string()),
  meta,
});
export type SimulationResponse = z.infer<typeof simulationResponseSchema>;

// ---------------------------------------------------------------- forecasting
export const forecastMethodSchema = z.enum(["auto", "seasonal_naive", "holt_winters", "holt_winters_damped"]);

export const forecastRunInputSchema = z.object({
  name: z.string().max(120).optional(),
  horizonMonths: z.number().int().min(1).max(36).default(12),
  method: forecastMethodSchema.default("auto"),
  annualGrowthPct: z.number().min(-90).max(500).default(0),
  intervalLevel: z.number().gt(0.5).lt(1).default(0.8),
  holdoutMonths: z.number().int().min(1).max(24).default(6),
  validationFolds: z.number().int().min(1).max(6).default(2),
  scenarioId: z.string().optional().nullable(),
});
export type ForecastRunInput = z.infer<typeof forecastRunInputSchema>;

const forecastPoint = z.object({ period: z.string(), forecast: z.number(), lower: z.number(), upper: z.number() });
const methodMetrics = z.object({
  method: z.string(),
  mape_pct: z.number().nullable(),
  wape_pct: z.number().nullable(),
  rmse: z.number().nullable(),
  bias_pct: z.number().nullable(),
  folds: z.number(),
});
export type MethodMetrics = z.infer<typeof methodMetrics>;

export const forecastResponseSchema = z.object({
  request_id: z.string().nullable(),
  horizon_months: z.number(),
  interval_level: z.number(),
  annual_growth_pct: z.number(),
  series: z.array(
    z.object({
      key: z.string(),
      customer_code: z.string().nullable(),
      sku: z.string().nullable(),
      method: z.string(),
      selection_reason: z.string(),
      validation: z.array(methodMetrics),
      parameters: z.record(z.string(), z.number().nullable()),
      points: z.array(forecastPoint),
      next_12_months_tons: z.number(),
      history_last_12_months_tons: z.number(),
      warnings: z.array(z.string()),
    }),
  ),
  aggregate: z.object({
    points: z.array(forecastPoint),
    seasonal_index: z.array(z.number()),
    interval_note: z.string(),
  }),
  method_summary: z.record(z.string(), z.number()),
  validation_summary: z.array(methodMetrics),
  warnings: z.array(z.string()),
  meta,
});
export type ForecastResponse = z.infer<typeof forecastResponseSchema>;

// ---------------------------------------------------------------- geospatial
export const geospatialResponseSchema = z.object({
  operation: z.string(),
  distance_matrix: z
    .array(z.object({ origin_code: z.string(), distances_miles: z.record(z.string(), z.number()) }))
    .nullable()
    .optional(),
  centers: z
    .array(
      z.object({
        index: z.number(),
        latitude: z.number(),
        longitude: z.number(),
        assigned_weight: z.number(),
        assigned_codes: z.array(z.string()),
        weighted_avg_miles: z.number(),
        nearest_origin_code: z.string().nullable(),
        nearest_origin_miles: z.number().nullable(),
      }),
    )
    .nullable()
    .optional(),
  coverage: z
    .array(
      z.object({
        origin_code: z.string(),
        covered_weight: z.number(),
        covered_pct: z.number(),
        covered_codes: z.array(z.string()),
      }),
    )
    .nullable()
    .optional(),
  network_coverage_pct: z.number().nullable().optional(),
  warnings: z.array(z.string()),
  meta,
});
export type GeospatialResponse = z.infer<typeof geospatialResponseSchema>;

export const healthSchema = z.object({
  status: z.string(),
  service: z.string(),
  version: z.string(),
  uptime_seconds: z.number(),
  auth_mode: z.string(),
  solvers: z.record(z.string(), z.boolean()),
  stateless: z.boolean(),
});
export type ComputeHealth = z.infer<typeof healthSchema>;
