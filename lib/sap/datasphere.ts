import "server-only";
import { parseODataMetadata, type InspectedMetadata } from "./mapping";

/**
 * SAP Datasphere consumption client (OData, server-side only).
 *
 * This is independent of the Power BI custom connector
 * (SapDataWarehouseCloudConnector.Contents), which is neither used nor modified.
 * Endpoints follow the documented Datasphere consumption API layout:
 *   {host}/api/v1/dwc/consumption/{analytical|relational}/{space}/{asset}/$metadata
 *   {host}/api/v1/dwc/consumption/{analytical|relational}/{space}/{asset}/{entitySet}
 * Exact entity sets, fields and required input parameters MUST be confirmed by
 * inspecting $metadata for each model — nothing here assumes them.
 */
export type ConsumptionKind = "analytical" | "relational";

export function sapConfig() {
  return {
    enabled: process.env.SAP_DATASPHERE_ENABLED === "true",
    host: (process.env.SAP_DATASPHERE_HOST ?? "").replace(/\/+$/, ""),
    clientId: process.env.SAP_DATASPHERE_CLIENT_ID ?? "",
    clientSecret: process.env.SAP_DATASPHERE_CLIENT_SECRET ?? "",
    tokenUrl: process.env.SAP_DATASPHERE_TOKEN_URL ?? "",
    defaultSpace: process.env.SAP_DATASPHERE_SPACE ?? "",
  };
}

export function sapReadiness(): { ready: boolean; problems: string[] } {
  const c = sapConfig();
  const problems: string[] = [];
  if (!c.enabled) problems.push("SAP_DATASPHERE_ENABLED is not 'true'");
  if (!c.host) problems.push("SAP_DATASPHERE_HOST is empty");
  if (!c.tokenUrl) problems.push("SAP_DATASPHERE_TOKEN_URL is empty");
  if (!c.clientId || !c.clientSecret) problems.push("OAuth client credentials are not configured");
  return { ready: problems.length === 0, problems };
}

let cachedToken: { value: string; expiresAt: number } | null = null;

async function token(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 30_000) return cachedToken.value;
  const c = sapConfig();
  const res = await fetch(c.tokenUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${Buffer.from(`${c.clientId}:${c.clientSecret}`).toString("base64")}`,
    },
    body: new URLSearchParams({ grant_type: "client_credentials" }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`SAP OAuth token request failed: HTTP ${res.status}`);
  const body = (await res.json()) as { access_token: string; expires_in?: number };
  cachedToken = { value: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 600) * 1000 };
  return cachedToken.value;
}

function assetBase(kind: ConsumptionKind, space: string, asset: string): string {
  const c = sapConfig();
  return `${c.host}/api/v1/dwc/consumption/${kind}/${encodeURIComponent(space)}/${encodeURIComponent(asset)}`;
}

async function sapGet(url: string, accept: string): Promise<Response> {
  const readiness = sapReadiness();
  if (!readiness.ready) throw new Error(`SAP Datasphere integration is not configured: ${readiness.problems.join("; ")}`);
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${await token()}`, Accept: accept },
    signal: AbortSignal.timeout(60_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`SAP Datasphere ${res.status} for ${new URL(url).pathname}: ${(await res.text()).slice(0, 300)}`);
  return res;
}

export async function inspectMetadata(kind: ConsumptionKind, space: string, asset: string): Promise<InspectedMetadata> {
  const res = await sapGet(`${assetBase(kind, space, asset)}/$metadata`, "application/xml");
  return parseODataMetadata(await res.text());
}

/**
 * Pages through an entity set with $top/$skip, following @odata.nextLink when
 * the server provides one. Input parameters are passed as an OData key
 * segment: EntitySet(P1='a',P2='b')/Set — confirm the exact form in $metadata.
 */
export async function* readEntitySet(
  kind: ConsumptionKind,
  space: string,
  asset: string,
  entitySet: string,
  opts: { pageSize: number; select?: string[]; filter?: string; parameters?: Record<string, string>; maxRows?: number },
): AsyncGenerator<Record<string, unknown>[]> {
  const paramSegment = opts.parameters && Object.keys(opts.parameters).length
    ? `(${Object.entries(opts.parameters).map(([k, v]) => `${k}='${v.replace(/'/g, "''")}'`).join(",")})/Set`
    : "";
  let skip = 0;
  let read = 0;
  let next: string | null = null;
  const max = opts.maxRows ?? Number.POSITIVE_INFINITY;
  while (read < max) {
    let url: string;
    if (next) url = next;
    else {
      const q = new URLSearchParams({ $top: String(opts.pageSize), $skip: String(skip) });
      if (opts.select?.length) q.set("$select", opts.select.join(","));
      if (opts.filter) q.set("$filter", opts.filter);
      url = `${assetBase(kind, space, asset)}/${encodeURIComponent(entitySet)}${paramSegment}?${q}`;
    }
    const body = (await (await sapGet(url, "application/json")).json()) as {
      value?: Record<string, unknown>[];
      "@odata.nextLink"?: string;
      d?: { results?: Record<string, unknown>[]; __next?: string };
    };
    const page = body.value ?? body.d?.results ?? [];
    if (!page.length) return;
    read += page.length;
    yield page;
    const link = body["@odata.nextLink"] ?? body.d?.__next ?? null;
    if (link) next = new URL(link, url).toString();
    else {
      next = null;
      skip += page.length;
      if (page.length < opts.pageSize) return;
    }
  }
}
