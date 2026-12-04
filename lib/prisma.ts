import "server-only";
import { createPrismaClient, type PrismaClient } from "./db-client";

/**
 * Lazily-created singleton. Lazy so that `next build` (which imports route
 * modules) never needs database credentials; reused across hot reloads in dev
 * and across invocations of a warm serverless instance.
 */
const globalForPrisma = globalThis as unknown as { __prisma?: PrismaClient };

function client(): PrismaClient {
  if (!globalForPrisma.__prisma) globalForPrisma.__prisma = createPrismaClient();
  return globalForPrisma.__prisma;
}

export const prisma = new Proxy({} as PrismaClient, {
  get(_target, prop, receiver) {
    const c = client();
    const value = Reflect.get(c, prop, receiver);
    return typeof value === "function" ? value.bind(c) : value;
  },
});
