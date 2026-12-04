import { handle, json } from "@/lib/api";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  return handle(async () => json(await prisma.product.findMany({ orderBy: { sku: "asc" } })));
}
