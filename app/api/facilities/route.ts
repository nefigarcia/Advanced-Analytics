import { handle, json } from "@/lib/api";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/** Facilities with their currently effective cost and capacity. */
export async function GET() {
  return handle(async () => {
    const now = new Date();
    const facilities = await prisma.facility.findMany({
      include: {
        facilityType: true,
        costs: { where: { effectiveFrom: { lte: now } }, orderBy: { effectiveFrom: "desc" }, take: 1 },
        capacities: { where: { effectiveFrom: { lte: now }, productId: null }, orderBy: { effectiveFrom: "desc" }, take: 1 },
        products: { include: { product: { select: { sku: true } } } },
        inventories: { orderBy: { asOfDate: "desc" }, take: 20, include: { product: { select: { sku: true } } } },
      },
      orderBy: [{ facilityTypeId: "asc" }, { code: "asc" }],
    });
    return json(
      facilities.map((f) => ({
        id: f.id,
        code: f.code,
        name: f.name,
        type: f.facilityType.code,
        typeName: f.facilityType.name,
        isProduction: f.facilityType.isProduction,
        isDistribution: f.facilityType.isDistribution,
        status: f.status,
        city: f.city,
        state: f.state,
        latitude: f.latitude,
        longitude: f.longitude,
        mustRemainOpen: f.mustRemainOpen,
        provenance: f.provenance,
        products: f.products.map((p) => p.product.sku).sort(),
        cost: f.costs[0] ?? null,
        capacity: f.capacities[0] ?? null,
        inventoryTons: f.inventories.reduce((s, i) => s + i.onHandTons, 0),
        updatedAt: f.updatedAt,
      })),
    );
  });
}
