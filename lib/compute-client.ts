import "server-only";
import type { z } from "zod";
import {
  forecastResponseSchema,
  geospatialResponseSchema,
  healthSchema,
  optimizationResponseSchema,
  simulationResponseSchema,
  type OptimizationRequest,
} from "./validations/compute";

/**
 * Server-to-server client for the Python compute API. Only ever executed on
 * the Next.js server: the API key never reaches the browser.
 */
export class ComputeError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly kind: "unreachable" | "timeout" | "validation" | "auth" | "server" | "contract",
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ComputeError";
  }
}

function baseUrl(): string {
  return (process.env.PYTHON_API_URL || "http://localhost:8000").replace(/\/+$/, "");
}

export function computeTimeoutMs(): number {
  return Number(process.env.COMPUTE_TIMEOUT_SECONDS ?? 240) * 1000;
}

/** Turn FastAPI/Pydantic 422 bodies into a readable message. */
function describeError(body: unknown): string {
  if (body && typeof body === "object" && "detail" in body) {
    const detail = (body as { detail: unknown }).detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) {
      return detail
        .slice(0, 8)
        .map((d: { loc?: unknown[]; msg?: string }) => `${(d.loc ?? []).slice(1).join(".")}: ${d.msg}`)
        .join("; ");
    }
  }
  return typeof body === "string" ? body.slice(0, 500) : "Unknown compute error";
}

async function call<S extends z.ZodTypeAny>(
  method: "GET" | "POST",
  path: string,
  schema: S,
  body?: unknown,
  timeoutMs = computeTimeoutMs(),
): Promise<z.infer<S>> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl()}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-API-Key": process.env.COMPUTE_API_KEY ?? "",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (err) {
    const e = err as Error;
    if (e.name === "TimeoutError" || e.name === "AbortError") {
      throw new ComputeError(`Compute request timed out after ${Math.round(timeoutMs / 1000)}s`, null, "timeout");
    }
    throw new ComputeError(
      `Compute service unreachable at ${baseUrl()} (${e.message}). Is \`docker compose up\` running?`,
      null,
      "unreachable",
    );
  }
  const text = await res.text();
  let json: unknown = text;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON body */
  }
  if (!res.ok) {
    const kind = res.status === 422 ? "validation" : res.status === 401 || res.status === 403 ? "auth" : "server";
    throw new ComputeError(`Compute ${res.status}: ${describeError(json)}`, res.status, kind, json);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new ComputeError(
      `Compute response violated the contract: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
      res.status,
      "contract",
    );
  }
  return parsed.data;
}

export const compute = {
  health: () => call("GET", "/health", healthSchema, undefined, 5000),
  optimize: (req: OptimizationRequest, timeoutMs?: number) =>
    call("POST", "/compute/optimize", optimizationResponseSchema, req, timeoutMs),
  simulate: (req: unknown, timeoutMs?: number) =>
    call("POST", "/compute/simulate", simulationResponseSchema, req, timeoutMs),
  forecast: (req: unknown, timeoutMs?: number) =>
    call("POST", "/compute/forecast", forecastResponseSchema, req, timeoutMs),
  geospatial: (req: unknown) => call("POST", "/compute/geospatial", geospatialResponseSchema, req, 60_000),
};
