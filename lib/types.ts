/** Client-side shapes of /api responses (JSON — dates are strings). */
import type { CostBreakdown, FacilityResult, MetricSummary, OptimizationKpis } from "./validations/compute";
import type { ScenarioParameters } from "./validations/scenario";

export type RunStatus = "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "TIMED_OUT";

export type ScenarioListItem = {
  id: string;
  slug: string | null;
  name: string;
  description: string | null;
  type: string;
  status: string;
  isExample: boolean;
  createdAt: string;
  updatedAt: string;
  parameters: ScenarioParameters;
  issues: string[];
  optimizationRuns: {
    id: string;
    status: RunStatus;
    solverStatus: string | null;
    totalAnnualCostUsd: number | null;
    createdAt: string;
    completedAt: string | null;
    isOptimal: boolean | null;
    kpis: OptimizationKpis | null;
  }[];
  _count: { optimizationRuns: number; simulationRuns: number };
};

export type Allocation = {
  id: string;
  legType: "INBOUND" | "OUTBOUND";
  originCode: string;
  destinationCode: string;
  productSku: string;
  quantityTons: number;
  distanceMiles: number;
  transitDays: number;
  transportCostUsd: number;
};

export type OptimizationRunDetail = {
  id: string;
  scenarioId: string;
  scenario: { id: string; name: string; type: string };
  status: RunStatus;
  solverStatus: string | null;
  solverName: string | null;
  isOptimal: boolean | null;
  objectiveValueUsd: number | null;
  bestBoundUsd: number | null;
  relativeGap: number | null;
  solveTimeMs: number | null;
  totalAnnualCostUsd: number | null;
  costBreakdown: CostBreakdown | null;
  kpis: (OptimizationKpis & { model_stats?: Record<string, number> }) | null;
  facilityResults: FacilityResult[] | null;
  unmetDemand: { customer_code: string; sku: string; tons: number }[] | null;
  warnings: string[] | null;
  errorMessage: string | null;
  parameterSnapshot: { parameters: ScenarioParameters; demandBasis: { description: string } };
  inputHash: string;
  computeVersion: string | null;
  queuedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  timeoutAt: string;
  createdAt: string;
  allocations: Allocation[];
};

export type SimulationRunDetail = {
  id: string;
  name: string | null;
  status: RunStatus;
  facilityCode: string | null;
  parameters: Record<string, number | boolean>;
  replications: number;
  baseSeed: number;
  confidenceLevel: number;
  summary: { metrics: Record<string, MetricSummary>; units: Record<string, string>; bottleneck: string | null; confidenceLevel: number } | null;
  timeSeries: { hour: number; dock_queue: number; docks_in_use: number; forklifts_working: number; forklifts_down: number; pick_queue: number; orders_in_system: number }[] | null;
  warnings: string[] | null;
  errorMessage: string | null;
  runtimeMs: number | null;
  createdAt: string;
  completedAt: string | null;
  results: { replication: number; seed: number; metrics: Record<string, number | null> }[];
  scenario: { id: string; name: string } | null;
};

export type ForecastPoint = { period: string; forecast: number; lower: number; upper: number };
export type MethodMetrics = { method: string; mape_pct: number | null; wape_pct: number | null; rmse: number | null; bias_pct: number | null; folds: number };

export type ForecastRunDetail = {
  id: string;
  name: string | null;
  status: RunStatus;
  horizonMonths: number;
  method: string;
  annualGrowthPct: number;
  intervalLevel: number;
  holdoutMonths: number;
  level: string;
  validation: { summary: MethodMetrics[]; methodCounts: Record<string, number> } | null;
  summary: {
    aggregate: { points: ForecastPoint[]; seasonal_index: number[]; interval_note: string };
    series: {
      key: string;
      customerCode: string | null;
      sku: string | null;
      method: string;
      reason: string;
      validation: MethodMetrics[];
      parameters: Record<string, number | null>;
      next12: number;
      last12: number;
      warnings: string[];
    }[];
  } | null;
  warnings: string[] | null;
  errorMessage: string | null;
  runtimeMs: number | null;
  createdAt: string;
  completedAt: string | null;
  totalHistory: { period: string; tons: number }[];
  series: {
    customer: string;
    sku: string;
    history: { period: string; tons: number }[];
    forecast: (ForecastPoint & { method: string })[];
  } | null;
};

export type NetworkData = {
  run: { id: string; status: string; solverStatus: string | null; scenarioName: string; totalAnnualCostUsd: number | null } | null;
  facilities: {
    code: string;
    name: string;
    type: string;
    status: string;
    city: string;
    state: string;
    latitude: number;
    longitude: number;
    provenance: string;
    capacityTons: number | null;
    fixedAnnualCostUsd: number | null;
    result: { isOpen: boolean; newlyOpened: boolean; closed: boolean; throughputTons: number; utilizationPct: number; customersServed: number } | null;
  }[];
  customers: { code: string; name: string; region: string; city: string; state: string; latitude: number; longitude: number; provenance: string; demandLast12mTons: number }[];
  lanes: { leg: string; origin: string; destination: string; tons: number; costUsd: number; miles: number }[];
};

export type RunListItem = {
  id: string;
  scenarioId: string;
  status: RunStatus;
  solverStatus: string | null;
  isOptimal: boolean | null;
  totalAnnualCostUsd: number | null;
  relativeGap: number | null;
  solveTimeMs: number | null;
  createdAt: string;
  completedAt: string | null;
  errorMessage: string | null;
  kpis: OptimizationKpis | null;
  scenario: { name: string; type: string };
};
