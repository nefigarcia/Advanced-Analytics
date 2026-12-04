import "server-only";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { ComputeError } from "./compute-client";

export class AppError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export function json<T>(data: T, init?: number | ResponseInit) {
  return NextResponse.json(data, typeof init === "number" ? { status: init } : init);
}

/** Uniform error mapping for route handlers. */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ZodError) {
      return json(
        {
          error: "Validation failed",
          issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        },
        400,
      );
    }
    if (err instanceof AppError) return json({ error: err.message, details: err.details }, err.status);
    if (err instanceof ComputeError) {
      return json({ error: err.message, kind: err.kind, details: err.details }, err.kind === "validation" ? 422 : 502);
    }
    const code = (err as { code?: string }).code;
    if (code === "P2025") return json({ error: "Record not found" }, 404);
    if (code === "P2002") return json({ error: "A record with this unique key already exists" }, 409);
    const message = (err as Error).message ?? "Internal error";
    if (/DATABASE_URL is not set|Can't reach database|ECONNREFUSED|ENOTFOUND|P1001/.test(message)) {
      return json({ error: "Database unavailable", detail: message }, 503);
    }
    console.error("[api] unhandled error", err);
    return json({ error: "Internal server error", detail: message }, 500);
  }
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new AppError("Request body must be valid JSON", 400);
  }
}
