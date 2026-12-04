"use client";

/** Browser-side helpers: the browser only ever talks to Next.js /api routes. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const b = body as { error?: string; issues?: { path: string; message: string }[]; details?: unknown } | null;
    let msg = b?.error ?? `Request failed (${res.status})`;
    if (b?.issues?.length) msg += `: ${b.issues.map((i) => `${i.path} ${i.message}`).join("; ")}`;
    if (Array.isArray(b?.details)) msg += `: ${(b.details as string[]).join("; ")}`;
    else if (b?.details && typeof b.details === "object" && "warnings" in (b.details as object)) {
      msg += `: ${((b.details as { warnings: string[] }).warnings ?? []).join("; ")}`;
    }
    throw new ApiError(msg, res.status, body);
  }
  return body as T;
}

export const isActive = (status?: string | null) => status === "QUEUED" || status === "RUNNING";
