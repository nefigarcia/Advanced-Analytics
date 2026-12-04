/**
 * SYNTHETIC, geographically plausible U.S. network for development.
 * Locations are real metro areas, but plant/warehouse sites, capacities,
 * costs and demand are invented — they are NOT verified Kingspan data.
 * Every record is written with provenance = SYNTHETIC.
 */

export const PRODUCTS = [
  { sku: "TPO-MEM", name: "TPO single-ply membrane", family: "Membranes", unitValueUsdPerTon: 3200, tonsPerPallet: 0.9, share: 0.3 },
  { sku: "PVC-MEM", name: "PVC single-ply membrane", family: "Membranes", unitValueUsdPerTon: 3800, tonsPerPallet: 0.85, share: 0.12 },
  { sku: "ISO-BRD", name: "Polyiso insulation board", family: "Insulation", unitValueUsdPerTon: 1400, tonsPerPallet: 0.45, share: 0.33 },
  { sku: "MOD-BIT", name: "Modified bitumen roll", family: "Bituminous", unitValueUsdPerTon: 1100, tonsPerPallet: 1.1, share: 0.15 },
  { sku: "ACC-KIT", name: "Roof accessories & coatings", family: "Accessories", unitValueUsdPerTon: 2600, tonsPerPallet: 0.8, share: 0.1 },
] as const;

export type Sku = (typeof PRODUCTS)[number]["sku"];

export const PLANTS: {
  code: string; name: string; city: string; state: string; lat: number; lon: number;
  capacityBySku: Partial<Record<Sku, number>>;
}[] = [
  { code: "PLT-HOU", name: "Synthetic Plant — Houston", city: "Houston", state: "TX", lat: 29.76, lon: -95.37, capacityBySku: { "TPO-MEM": 75000, "MOD-BIT": 55000, "ACC-KIT": 30000 } },
  { code: "PLT-GVL", name: "Synthetic Plant — Greenville", city: "Greenville", state: "SC", lat: 34.85, lon: -82.4, capacityBySku: { "ISO-BRD": 60000, "TPO-MEM": 70000 } },
  { code: "PLT-JOL", name: "Synthetic Plant — Joliet", city: "Joliet", state: "IL", lat: 41.53, lon: -88.08, capacityBySku: { "ISO-BRD": 60000, "PVC-MEM": 45000, "ACC-KIT": 30000 } },
  { code: "PLT-STK", name: "Synthetic Plant — Stockton", city: "Stockton", state: "CA", lat: 37.96, lon: -121.29, capacityBySku: { "ISO-BRD": 55000, "TPO-MEM": 60000, "ACC-KIT": 30000 } },
  { code: "PLT-ALN", name: "Synthetic Plant — Allentown", city: "Allentown", state: "PA", lat: 40.6, lon: -75.47, capacityBySku: { "MOD-BIT": 55000, "PVC-MEM": 45000, "ISO-BRD": 60000 } },
];

type Wh = {
  code: string; name: string; city: string; state: string; lat: number; lon: number;
  status: "EXISTING" | "CANDIDATE"; capacity: number; fixed: number; handling: number; capex: number; closing: number;
  mustRemainOpen?: boolean;
};

export const WAREHOUSES: Wh[] = [
  { code: "DC-ATL", name: "Atlanta DC", city: "McDonough", state: "GA", lat: 33.45, lon: -84.15, status: "EXISTING", capacity: 85000, fixed: 2_600_000, handling: 11.5, capex: 0, closing: 3_000_000, mustRemainOpen: true },
  { code: "DC-DAL", name: "Dallas DC", city: "Lancaster", state: "TX", lat: 32.59, lon: -96.76, status: "EXISTING", capacity: 85000, fixed: 2_400_000, handling: 10.5, capex: 0, closing: 2_800_000, mustRemainOpen: true },
  { code: "DC-CHI", name: "Chicago DC", city: "Bolingbrook", state: "IL", lat: 41.7, lon: -88.07, status: "EXISTING", capacity: 90000, fixed: 2_900_000, handling: 12.0, capex: 0, closing: 3_200_000, mustRemainOpen: true },
  { code: "DC-NJ", name: "New Jersey DC", city: "Edison", state: "NJ", lat: 40.52, lon: -74.41, status: "EXISTING", capacity: 80000, fixed: 3_300_000, handling: 13.5, capex: 0, closing: 3_500_000, mustRemainOpen: true },
  { code: "DC-LA", name: "Inland Empire DC", city: "Ontario", state: "CA", lat: 34.06, lon: -117.65, status: "EXISTING", capacity: 75000, fixed: 3_100_000, handling: 13.0, capex: 0, closing: 3_400_000, mustRemainOpen: true },
  { code: "DC-DEN", name: "Denver DC", city: "Aurora", state: "CO", lat: 39.73, lon: -104.83, status: "EXISTING", capacity: 45000, fixed: 1_700_000, handling: 11.0, capex: 0, closing: 2_000_000 },
  // Candidates: leased cross-dock/DC space (lower fixed cost than legacy owned DCs); capex = racking, MHE, IT, fit-out.
  { code: "CW-PHX", name: "Phoenix (candidate)", city: "Goodyear", state: "AZ", lat: 33.44, lon: -112.36, status: "CANDIDATE", capacity: 60000, fixed: 1_400_000, handling: 11.0, capex: 5_200_000, closing: 0 },
  { code: "CW-SEA", name: "Seattle (candidate)", city: "Kent", state: "WA", lat: 47.38, lon: -122.23, status: "CANDIDATE", capacity: 50000, fixed: 1_680_000, handling: 12.5, capex: 5_760_000, closing: 0 },
  { code: "CW-CLT", name: "Charlotte (candidate)", city: "Charlotte", state: "NC", lat: 35.23, lon: -80.84, status: "CANDIDATE", capacity: 65000, fixed: 1_320_000, handling: 10.5, capex: 4_800_000, closing: 0 },
  { code: "CW-COL", name: "Columbus (candidate)", city: "Groveport", state: "OH", lat: 39.85, lon: -82.88, status: "CANDIDATE", capacity: 65000, fixed: 1_240_000, handling: 10.0, capex: 4_480_000, closing: 0 },
  { code: "CW-KC", name: "Kansas City (candidate)", city: "Edwardsville", state: "KS", lat: 39.06, lon: -94.82, status: "CANDIDATE", capacity: 55000, fixed: 1_080_000, handling: 9.5, capex: 4_160_000, closing: 0 },
  { code: "CW-ORL", name: "Orlando (candidate)", city: "Orlando", state: "FL", lat: 28.47, lon: -81.4, status: "CANDIDATE", capacity: 60000, fixed: 1_520_000, handling: 11.5, capex: 5_440_000, closing: 0 },
  { code: "CW-SLC", name: "Salt Lake City (candidate)", city: "West Valley City", state: "UT", lat: 40.69, lon: -112.0, status: "CANDIDATE", capacity: 45000, fixed: 1_160_000, handling: 10.5, capex: 4_000_000, closing: 0 },
  { code: "CW-NSH", name: "Nashville (candidate)", city: "Lebanon", state: "TN", lat: 36.21, lon: -86.29, status: "CANDIDATE", capacity: 60000, fixed: 1_200_000, handling: 10.0, capex: 4_400_000, closing: 0 },
  { code: "CW-MSP", name: "Minneapolis (candidate)", city: "Shakopee", state: "MN", lat: 44.8, lon: -93.53, status: "CANDIDATE", capacity: 45000, fixed: 1_280_000, handling: 11.0, capex: 4_320_000, closing: 0 },
];

export type Region = "Northeast" | "Southeast" | "Midwest" | "South Central" | "Mountain" | "Pacific";

export const REGION_PROFILE: Record<Region, { growthPct: number; seasonality: number }> = {
  Northeast: { growthPct: 1.5, seasonality: 0.38 },
  Midwest: { growthPct: 1.0, seasonality: 0.4 },
  Mountain: { growthPct: 7.0, seasonality: 0.3 },
  Pacific: { growthPct: 2.0, seasonality: 0.18 },
  Southeast: { growthPct: 6.0, seasonality: 0.14 },
  "South Central": { growthPct: 5.0, seasonality: 0.16 },
};

export const CUSTOMERS: { code: string; name: string; city: string; state: string; region: Region; lat: number; lon: number; weight: number }[] = [
  { code: "CUS-NYC", name: "New York Metro", city: "New York", state: "NY", region: "Northeast", lat: 40.71, lon: -74.01, weight: 10 },
  { code: "CUS-BOS", name: "Boston Metro", city: "Boston", state: "MA", region: "Northeast", lat: 42.36, lon: -71.06, weight: 5 },
  { code: "CUS-PHL", name: "Philadelphia Metro", city: "Philadelphia", state: "PA", region: "Northeast", lat: 39.95, lon: -75.17, weight: 5 },
  { code: "CUS-PIT", name: "Pittsburgh Metro", city: "Pittsburgh", state: "PA", region: "Northeast", lat: 40.44, lon: -79.99, weight: 2.5 },
  { code: "CUS-DCA", name: "Washington–Baltimore", city: "Washington", state: "DC", region: "Northeast", lat: 38.91, lon: -77.04, weight: 6 },
  { code: "CUS-ATL", name: "Atlanta Metro", city: "Atlanta", state: "GA", region: "Southeast", lat: 33.75, lon: -84.39, weight: 6 },
  { code: "CUS-MIA", name: "South Florida", city: "Miami", state: "FL", region: "Southeast", lat: 25.76, lon: -80.19, weight: 5 },
  { code: "CUS-TPA", name: "Tampa Bay", city: "Tampa", state: "FL", region: "Southeast", lat: 27.95, lon: -82.46, weight: 4 },
  { code: "CUS-ORL", name: "Central Florida", city: "Orlando", state: "FL", region: "Southeast", lat: 28.54, lon: -81.38, weight: 3.5 },
  { code: "CUS-JAX", name: "Jacksonville Metro", city: "Jacksonville", state: "FL", region: "Southeast", lat: 30.33, lon: -81.66, weight: 2.5 },
  { code: "CUS-CLT", name: "Charlotte Metro", city: "Charlotte", state: "NC", region: "Southeast", lat: 35.23, lon: -80.84, weight: 3.5 },
  { code: "CUS-RDU", name: "Raleigh–Durham", city: "Raleigh", state: "NC", region: "Southeast", lat: 35.78, lon: -78.64, weight: 3 },
  { code: "CUS-BNA", name: "Nashville Metro", city: "Nashville", state: "TN", region: "Southeast", lat: 36.16, lon: -86.78, weight: 3 },
  { code: "CUS-CHI", name: "Chicagoland", city: "Chicago", state: "IL", region: "Midwest", lat: 41.88, lon: -87.63, weight: 8 },
  { code: "CUS-DTW", name: "Detroit Metro", city: "Detroit", state: "MI", region: "Midwest", lat: 42.33, lon: -83.05, weight: 4 },
  { code: "CUS-CMH", name: "Columbus Metro", city: "Columbus", state: "OH", region: "Midwest", lat: 39.96, lon: -83.0, weight: 3 },
  { code: "CUS-IND", name: "Indianapolis Metro", city: "Indianapolis", state: "IN", region: "Midwest", lat: 39.77, lon: -86.16, weight: 3 },
  { code: "CUS-MSP", name: "Twin Cities", city: "Minneapolis", state: "MN", region: "Midwest", lat: 44.98, lon: -93.27, weight: 3.5 },
  { code: "CUS-STL", name: "St. Louis Metro", city: "St. Louis", state: "MO", region: "Midwest", lat: 38.63, lon: -90.2, weight: 3 },
  { code: "CUS-MCI", name: "Kansas City Metro", city: "Kansas City", state: "MO", region: "Midwest", lat: 39.1, lon: -94.58, weight: 2.5 },
  { code: "CUS-MKE", name: "Milwaukee Metro", city: "Milwaukee", state: "WI", region: "Midwest", lat: 43.04, lon: -87.91, weight: 2 },
  { code: "CUS-DFW", name: "Dallas–Fort Worth", city: "Dallas", state: "TX", region: "South Central", lat: 32.78, lon: -96.8, weight: 7 },
  { code: "CUS-HOU", name: "Greater Houston", city: "Houston", state: "TX", region: "South Central", lat: 29.76, lon: -95.37, weight: 7 },
  { code: "CUS-SAT", name: "San Antonio Metro", city: "San Antonio", state: "TX", region: "South Central", lat: 29.42, lon: -98.49, weight: 3.5 },
  { code: "CUS-AUS", name: "Austin Metro", city: "Austin", state: "TX", region: "South Central", lat: 30.27, lon: -97.74, weight: 3.5 },
  { code: "CUS-OKC", name: "Oklahoma City Metro", city: "Oklahoma City", state: "OK", region: "South Central", lat: 35.47, lon: -97.52, weight: 2 },
  { code: "CUS-MSY", name: "New Orleans Metro", city: "New Orleans", state: "LA", region: "South Central", lat: 29.95, lon: -90.07, weight: 2 },
  { code: "CUS-DEN", name: "Denver Front Range", city: "Denver", state: "CO", region: "Mountain", lat: 39.74, lon: -104.99, weight: 4 },
  { code: "CUS-PHX", name: "Phoenix Metro", city: "Phoenix", state: "AZ", region: "Mountain", lat: 33.45, lon: -112.07, weight: 5.5 },
  { code: "CUS-SLC", name: "Wasatch Front", city: "Salt Lake City", state: "UT", region: "Mountain", lat: 40.76, lon: -111.89, weight: 2.5 },
  { code: "CUS-LAS", name: "Las Vegas Valley", city: "Las Vegas", state: "NV", region: "Mountain", lat: 36.17, lon: -115.14, weight: 3 },
  { code: "CUS-LAX", name: "Greater Los Angeles", city: "Los Angeles", state: "CA", region: "Pacific", lat: 34.05, lon: -118.24, weight: 9 },
  { code: "CUS-SAN", name: "San Diego Metro", city: "San Diego", state: "CA", region: "Pacific", lat: 32.72, lon: -117.16, weight: 3 },
  { code: "CUS-SFO", name: "San Francisco Bay Area", city: "San Francisco", state: "CA", region: "Pacific", lat: 37.77, lon: -122.42, weight: 6 },
  { code: "CUS-SAC", name: "Sacramento Metro", city: "Sacramento", state: "CA", region: "Pacific", lat: 38.58, lon: -121.49, weight: 2.5 },
  { code: "CUS-SEA", name: "Puget Sound", city: "Seattle", state: "WA", region: "Pacific", lat: 47.61, lon: -122.33, weight: 4.5 },
  { code: "CUS-PDX", name: "Portland Metro", city: "Portland", state: "OR", region: "Pacific", lat: 45.52, lon: -122.68, weight: 3 },
];

/** Target total for the most recent 12 months of history (short tons). */
export const TARGET_ANNUAL_TONS = 400_000;
export const HISTORY_MONTHS = 36;
/** History ends with the month before the current one, e.g. Nov-2026 when run in Dec-2026. */
export function historyEnd(now = new Date()): { year: number; month0: number } {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return { year: d.getUTCFullYear(), month0: d.getUTCMonth() };
}

/** Deterministic PRNG (mulberry32) so every developer seeds identical data. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(r: () => number): number {
  const u = Math.max(r(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

export type DemandPoint = { customerCode: string; sku: Sku; year: number; month0: number; tons: number };

export function generateDemand(now = new Date()): DemandPoint[] {
  const r = rng(20261202);
  const end = historyEnd(now);
  const endIdx = end.year * 12 + end.month0;
  const totalWeight = CUSTOMERS.reduce((s, c) => s + c.weight, 0);
  const raw: DemandPoint[] = [];
  for (const c of CUSTOMERS) {
    const prof = REGION_PROFILE[c.region];
    for (const p of PRODUCTS) {
      const tilt = 1 + 0.25 * (r() - 0.5); // local product-mix variation
      const base = ((c.weight / totalWeight) * p.share * tilt) / 12;
      for (let k = HISTORY_MONTHS - 1; k >= 0; k--) {
        const idx = endIdx - k;
        const month0 = ((idx % 12) + 12) % 12;
        const yearsBeforeEnd = k / 12;
        const trend = (1 + prof.growthPct / 100) ** -yearsBeforeEnd;
        const season = 1 + prof.seasonality * Math.sin((2 * Math.PI * (month0 + 1 - 3)) / 12);
        const noise = Math.exp(0.08 * gaussian(r));
        raw.push({ customerCode: c.code, sku: p.sku, year: Math.floor(idx / 12), month0, tons: base * trend * season * noise });
      }
    }
  }
  // scale so the most recent 12 months total TARGET_ANNUAL_TONS
  const last12 = raw.filter((d) => d.year * 12 + d.month0 > endIdx - 12).reduce((s, d) => s + d.tons, 0);
  const scale = TARGET_ANNUAL_TONS / last12;
  return raw.map((d) => ({ ...d, tons: Math.round(d.tons * scale * 1000) / 1000 }));
}

export const EXAMPLE_SCENARIOS = [
  {
    slug: "current-network",
    name: "Current distribution network",
    type: "BASELINE" as const,
    description: "Existing warehouses only, current demand and freight. Reference case for comparisons.",
    parameters: { candidateCodes: [] as string[] },
  },
  {
    slug: "new-warehouse-phoenix",
    name: "New warehouse opening — Phoenix",
    type: "NEW_WAREHOUSE" as const,
    description: "Force-open the Phoenix candidate alongside the existing network and re-optimize flows.",
    parameters: { candidateCodes: ["CW-PHX"], forceOpenCodes: ["CW-PHX"] },
  },
  {
    slug: "demand-growth-15",
    name: "Demand growth +15%",
    type: "DEMAND_GROWTH" as const,
    description: "Current network under a 15% uplift on trailing-12-month demand. Exposes capacity shortfalls.",
    parameters: { candidateCodes: [] as string[], demandGrowthPct: 15 },
  },
  {
    slug: "freight-inflation-25",
    name: "Freight inflation +25%",
    type: "FREIGHT_INFLATION" as const,
    description: "All inbound and outbound freight rates +25% on the current network.",
    parameters: { candidateCodes: [] as string[], freightMultiplier: 1.25 },
  },
  {
    slug: "capacity-reduction-atl-chi",
    name: "Capacity reduction — Atlanta & Chicago",
    type: "CAPACITY_REDUCTION" as const,
    description: "Atlanta DC loses 40% and Chicago DC 20% of throughput capacity (e.g. racking rebuild).",
    parameters: { candidateCodes: [] as string[], facilityCapacityOverrides: { "DC-ATL": 0.6, "DC-CHI": 0.8 } },
  },
  {
    slug: "optimized-expansion",
    name: "Optimized network expansion",
    type: "OPTIMIZED_EXPANSION" as const,
    description: "Optimizer may open up to 3 candidate DCs within a $20M capital budget.",
    parameters: { candidateCodes: null, maxNewWarehouses: 3, capitalBudgetUsd: 20_000_000 },
  },
];

export const DATA_SOURCES = [
  { name: "SAP_SD_RL_BillingDocumentItem_V2", targetEntity: "DEMAND", note: "Billed quantities by customer/material/date — primary demand history candidate." },
  { name: "SAP_SD_RL_SalesDocumentItem_V2", targetEntity: "DEMAND", note: "Order-intake view of demand (orders vs. billing)." },
  { name: "LO_RL_AM_Customer_MD", targetEntity: "CUSTOMER_LOCATION", note: "Customer master — ship-to geography for demand regions." },
  { name: "KRW_NA_SM_NET_MARGIN", targetEntity: "FINANCIAL", note: "Net margin model — cost-to-serve validation." },
];
