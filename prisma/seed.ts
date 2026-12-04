/**
 * Safe development seed: `npm run db:seed`
 *
 * - Writes ONLY synthetic records, keyed by natural codes.
 * - Additive: creates what is missing, never updates or deletes existing rows
 *   (user edits and real/SAP data are preserved). Re-running is a no-op.
 * - Refuses to run with NODE_ENV=production unless SEED_ALLOW_PRODUCTION=true.
 */
import "dotenv/config";
import { createPrismaClient } from "../lib/db-client";
import type { Prisma } from "../lib/generated/prisma/client";
import {
  CUSTOMERS,
  DATA_SOURCES,
  EXAMPLE_SCENARIOS,
  PLANTS,
  PRODUCTS,
  WAREHOUSES,
  generateDemand,
  historyEnd,
} from "./synthetic-data";

if (process.env.NODE_ENV === "production" && process.env.SEED_ALLOW_PRODUCTION !== "true") {
  console.error("Refusing to seed with NODE_ENV=production (set SEED_ALLOW_PRODUCTION=true to override).");
  process.exit(1);
}

const prisma = createPrismaClient(process.env.DIRECT_URL || process.env.DATABASE_URL);
const counts: Record<string, { created: number; existing: number }> = {};
const tally = (entity: string, created: boolean) => {
  counts[entity] ??= { created: 0, existing: 0 };
  counts[entity][created ? "created" : "existing"]++;
};

/** create-if-missing: returns the record and whether it was created. */
async function ensure<T extends { id: string }>(
  entity: string,
  find: () => Promise<T | null>,
  create: () => Promise<T>,
): Promise<T> {
  const found = await find();
  tally(entity, !found);
  return found ?? (await create());
}

const COST_EFFECTIVE = new Date("2026-01-01T00:00:00Z");

async function main() {
  console.log("Seeding SYNTHETIC development data (additive, non-destructive)…");

  const plantType = await ensure("FacilityType",
    () => prisma.facilityType.findUnique({ where: { code: "PLANT" } }),
    () => prisma.facilityType.create({ data: { code: "PLANT", name: "Manufacturing plant", isProduction: true, description: "Produces roofing & waterproofing products" } }));
  const dcType = await ensure("FacilityType",
    () => prisma.facilityType.findUnique({ where: { code: "DISTRIBUTION_CENTER" } }),
    () => prisma.facilityType.create({ data: { code: "DISTRIBUTION_CENTER", name: "Distribution center", isDistribution: true, description: "Existing or candidate warehouse serving demand regions" } }));

  const products = new Map<string, string>();
  for (const p of PRODUCTS) {
    const row = await ensure("Product",
      () => prisma.product.findUnique({ where: { sku: p.sku } }),
      () => prisma.product.create({ data: { sku: p.sku, name: p.name, family: p.family, unitValueUsdPerTon: p.unitValueUsdPerTon, tonsPerPallet: p.tonsPerPallet, provenance: "SYNTHETIC" } }));
    products.set(p.sku, row.id);
  }

  const facilityIds = new Map<string, string>();
  for (const pl of PLANTS) {
    const total = Object.values(pl.capacityBySku).reduce((s, v) => s + (v ?? 0), 0);
    const f = await ensure("Facility",
      () => prisma.facility.findUnique({ where: { code: pl.code } }),
      () => prisma.facility.create({
        data: {
          code: pl.code, name: pl.name, facilityTypeId: plantType.id, status: "EXISTING", city: pl.city, state: pl.state,
          latitude: pl.lat, longitude: pl.lon, mustRemainOpen: true, provenance: "SYNTHETIC",
          notes: "Synthetic plant location — not a verified Kingspan site.",
          products: { create: Object.keys(pl.capacityBySku).map((sku) => ({ productId: products.get(sku)! })) },
          capacities: {
            create: [
              { productId: null, throughputTonsPerYear: total, effectiveFrom: COST_EFFECTIVE },
              ...Object.entries(pl.capacityBySku).map(([sku, cap]) => ({ productId: products.get(sku)!, throughputTonsPerYear: cap!, effectiveFrom: COST_EFFECTIVE })),
            ],
          },
          costs: { create: { fixedAnnualCostUsd: 0, handlingCostPerTonUsd: 0, effectiveFrom: COST_EFFECTIVE } },
        },
      }));
    facilityIds.set(pl.code, f.id);
  }

  const allSkus = PRODUCTS.map((p) => p.sku);
  for (const w of WAREHOUSES) {
    const f = await ensure("Facility",
      () => prisma.facility.findUnique({ where: { code: w.code } }),
      () => prisma.facility.create({
        data: {
          code: w.code, name: w.name, facilityTypeId: dcType.id, status: w.status, city: w.city, state: w.state,
          latitude: w.lat, longitude: w.lon, mustRemainOpen: !!w.mustRemainOpen, provenance: "SYNTHETIC",
          notes: w.status === "CANDIDATE" ? "Synthetic candidate site for network studies." : "Synthetic existing DC — not a verified Kingspan site.",
          products: { create: allSkus.map((sku) => ({ productId: products.get(sku)! })) },
          capacities: {
            create: {
              productId: null, throughputTonsPerYear: w.capacity, effectiveFrom: COST_EFFECTIVE,
              storageTons: Math.round((w.capacity * 30) / 365), dockDoors: Math.max(4, Math.round(w.capacity / 8000)),
            },
          },
          costs: {
            create: {
              fixedAnnualCostUsd: w.fixed, handlingCostPerTonUsd: w.handling, openingCapexUsd: w.capex,
              closingCostUsd: w.closing, effectiveFrom: COST_EFFECTIVE,
            },
          },
        },
      }));
    facilityIds.set(w.code, f.id);
  }

  const customerIds = new Map<string, string>();
  for (const c of CUSTOMERS) {
    const row = await ensure("CustomerLocation",
      () => prisma.customerLocation.findUnique({ where: { code: c.code } }),
      () => prisma.customerLocation.create({
        data: { code: c.code, name: c.name, region: c.region, city: c.city, state: c.state, latitude: c.lat, longitude: c.lon, provenance: "SYNTHETIC" },
      }));
    customerIds.set(c.code, row.id);
  }

  // Demand: insert-only (skipDuplicates) on the (customer, product, month) key.
  const demand = generateDemand();
  let inserted = 0;
  for (let i = 0; i < demand.length; i += 2000) {
    const res = await prisma.demand.createMany({
      data: demand.slice(i, i + 2000).map((d) => ({
        customerLocationId: customerIds.get(d.customerCode)!,
        productId: products.get(d.sku)!,
        periodStart: new Date(Date.UTC(d.year, d.month0, 1)),
        quantityTons: d.tons,
        provenance: "SYNTHETIC" as const,
      })),
      skipDuplicates: true,
    });
    inserted += res.count;
  }
  counts.Demand = { created: inserted, existing: demand.length - inserted };

  // Inventory snapshot at existing DCs (21 days of cover at ~85% utilisation)
  const end = historyEnd();
  const asOf = new Date(Date.UTC(end.year, end.month0 + 1, 0));
  const invRows: Prisma.InventoryCreateManyInput[] = [];
  for (const w of WAREHOUSES.filter((x) => x.status === "EXISTING")) {
    for (const p of PRODUCTS) {
      const onHand = Math.round(w.capacity * 0.85 * p.share * (21 / 365));
      invRows.push({
        facilityId: facilityIds.get(w.code)!, productId: products.get(p.sku)!, asOfDate: asOf,
        onHandTons: onHand, safetyStockTons: Math.round(onHand * 0.35), targetDaysOfCover: 21, provenance: "SYNTHETIC",
      });
    }
  }
  const inv = await prisma.inventory.createMany({ data: invRows, skipDuplicates: true });
  counts.Inventory = { created: inv.count, existing: invRows.length - inv.count };

  // Default freight tariffs (synthetic, 2026 market levels). Outbound is a blended
  // full/partial-truckload rate: deliveries to distributors are often partial loads,
  // and low-density insulation cubes out a trailer at ~12 t, so $/ton-mile is well
  // above dense FTL. Inbound plant→DC moves are full truckloads.
  const rates = [
    { code: "RATE-OUT-FTL-2026", legType: "OUTBOUND" as const, ratePerTonMileUsd: 0.19, fixedPerTonUsd: 9, fuelSurchargePct: 18 },
    { code: "RATE-IN-FTL-2026", legType: "INBOUND" as const, ratePerTonMileUsd: 0.085, fixedPerTonUsd: 4, fuelSurchargePct: 18 },
  ];
  for (const r of rates) {
    await ensure("FreightRate",
      () => prisma.freightRate.findUnique({ where: { code: r.code } }),
      () => prisma.freightRate.create({ data: { ...r, mode: "TRUCK_FTL", effectiveFrom: COST_EFFECTIVE, provenance: "SYNTHETIC" } }));
  }

  // Example lane rules: one restriction, one contracted-rate override
  const lanes = [
    {
      code: "LANE-HOU-SEA-BLOCK", originCode: "PLT-HOU", destCode: "CW-SEA", legType: "INBOUND" as const, isAllowed: false,
      notes: "Synthetic restriction: no contracted carrier on this lane.", rate: null,
    },
    {
      code: "LANE-STK-LA-CONTRACT", originCode: "PLT-STK", destCode: "DC-LA", legType: "INBOUND" as const, isAllowed: true,
      notes: "Synthetic dedicated-fleet contract rate.",
      rate: { code: "RATE-STK-LA-CONTRACT", ratePerTonMileUsd: 0.065, fixedPerTonUsd: 3, fuelSurchargePct: 15 },
    },
  ];
  for (const l of lanes) {
    const lane = await ensure("TransportationLane",
      () => prisma.transportationLane.findUnique({ where: { code: l.code } }),
      () => prisma.transportationLane.create({
        data: {
          code: l.code, originFacilityId: facilityIds.get(l.originCode)!, destinationFacilityId: facilityIds.get(l.destCode)!,
          legType: l.legType, mode: "TRUCK_FTL", isAllowed: l.isAllowed, notes: l.notes, provenance: "SYNTHETIC",
        },
      }));
    if (l.rate) {
      const rate = l.rate;
      await ensure("FreightRate",
        () => prisma.freightRate.findUnique({ where: { code: rate.code } }),
        () => prisma.freightRate.create({
          data: { ...rate, laneId: lane.id, legType: l.legType, mode: "TRUCK_FTL", effectiveFrom: COST_EFFECTIVE, provenance: "SYNTHETIC" },
        }));
    }
  }

  for (const s of EXAMPLE_SCENARIOS) {
    await ensure("Scenario",
      () => prisma.scenario.findUnique({ where: { slug: s.slug } }),
      () => prisma.scenario.create({
        data: {
          slug: s.slug, name: s.name, description: s.description, type: s.type, status: "READY", isExample: true,
          parameters: { create: Object.entries(s.parameters).map(([key, value]) => ({ key, value: value as Prisma.InputJsonValue })) },
        },
      }));
  }

  for (const d of DATA_SOURCES) {
    await ensure("DataSourceConfiguration",
      () => prisma.dataSourceConfiguration.findUnique({ where: { name: d.name } }),
      () => prisma.dataSourceConfiguration.create({
        data: { name: d.name, sourceType: "SAP_DATASPHERE", enabled: false, assetName: d.name, targetEntity: d.targetEntity, lastSyncMessage: d.note },
      }));
  }

  console.table(counts);
  console.log("Done. Existing rows were left untouched.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
