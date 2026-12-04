/**
 * Pure mapping/validation for SAP Datasphere rows → application entities.
 * Mappings are explicit (no field-name guessing) and validated against the
 * inspected $metadata before any data is read.
 */
import { z } from "zod";

export type MetadataProperty = { name: string; type: string; nullable: boolean; label?: string };
export type MetadataEntity = { name: string; properties: MetadataProperty[]; isParameterEntity: boolean };
export type InspectedMetadata = {
  entities: MetadataEntity[];
  entitySets: { name: string; entityType: string }[];
  requiresParameters: boolean;
};

export const TARGET_FIELDS = {
  DEMAND: {
    customerCode: { required: true, description: "Customer / demand-region code matching CustomerLocation.code" },
    sku: { required: true, description: "Material / product code matching Product.sku" },
    period: { required: true, description: "Billing or delivery date (YYYY-MM-DD, YYYYMMDD, or YYYY-MM)" },
    quantity: { required: true, description: "Quantity in the source unit" },
    unit: { required: false, description: "Unit of measure field (validated against unitFactors)" },
  },
} as const;
export type TargetEntity = keyof typeof TARGET_FIELDS;

export const demandMappingSchema = z.object({
  entitySet: z.string().min(1),
  /** targetField → source property name */
  fields: z.object({
    customerCode: z.string().min(1),
    sku: z.string().min(1),
    period: z.string().min(1),
    quantity: z.string().min(1),
    unit: z.string().optional(),
  }),
  /** Conversion factors to short tons by source unit, e.g. { "KG": 0.00110231, "TO": 1.10231 }. */
  unitFactors: z.record(z.string(), z.number().positive()).default({}),
  /** Factor applied when no unit field is mapped. */
  defaultFactor: z.number().positive().default(1),
  /** Optional value maps, e.g. SAP customer number → CustomerLocation.code. */
  customerCodeMap: z.record(z.string(), z.string()).default({}),
  skuMap: z.record(z.string(), z.string()).default({}),
  /** Optional OData $filter (e.g. sales org); passed through unmodified. */
  filter: z.string().optional(),
  /** Analytical-model input parameters, if $metadata says they are required. */
  parameters: z.record(z.string(), z.string()).default({}),
});
export type DemandMapping = z.infer<typeof demandMappingSchema>;

export function validateMappingAgainstMetadata(mapping: DemandMapping, meta: InspectedMetadata): string[] {
  const errors: string[] = [];
  const set = meta.entitySets.find((s) => s.name === mapping.entitySet);
  if (!set) {
    errors.push(`Entity set "${mapping.entitySet}" not found. Available: ${meta.entitySets.map((s) => s.name).join(", ")}`);
    return errors;
  }
  const typeName = set.entityType.split(".").pop();
  const entity = meta.entities.find((e) => e.name === typeName);
  const props = new Set(entity?.properties.map((p) => p.name) ?? []);
  for (const [target, source] of Object.entries(mapping.fields)) {
    if (source && !props.has(source)) errors.push(`Mapped field ${target} → "${source}" does not exist on ${typeName}`);
  }
  if (meta.requiresParameters && !Object.keys(mapping.parameters).length) {
    errors.push("This model declares input parameters; provide values in mapping.parameters.");
  }
  return errors;
}

export function parsePeriod(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  let m = /^(\d{4})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}`;
  m = /^(\d{4})(\d{2})(\d{2})?$/.exec(s);
  if (m) return `${m[1]}-${m[2]}`;
  m = /\/Date\((\d+)\)\//.exec(s); // OData v2 JSON date
  if (m) return new Date(Number(m[1])).toISOString().slice(0, 7);
  return null;
}

export type MappedDemand = { customerCode: string; sku: string; period: string; tons: number };

export function mapDemandRows(
  rows: Record<string, unknown>[],
  mapping: DemandMapping,
  known: { customers: Set<string>; skus: Set<string> },
): { rows: MappedDemand[]; rejected: { reason: string; count: number }[] } {
  const rejected = new Map<string, number>();
  const reject = (r: string) => rejected.set(r, (rejected.get(r) ?? 0) + 1);
  const agg = new Map<string, MappedDemand>();
  for (const row of rows) {
    const rawCustomer = String(row[mapping.fields.customerCode] ?? "").trim();
    const rawSku = String(row[mapping.fields.sku] ?? "").trim();
    const customerCode = mapping.customerCodeMap[rawCustomer] ?? rawCustomer;
    const sku = mapping.skuMap[rawSku] ?? rawSku;
    const period = parsePeriod(row[mapping.fields.period]);
    const qty = Number(row[mapping.fields.quantity]);
    if (!customerCode || !known.customers.has(customerCode)) { reject("unknown customer code"); continue; }
    if (!sku || !known.skus.has(sku)) { reject("unknown SKU"); continue; }
    if (!period) { reject("unparseable period"); continue; }
    if (!Number.isFinite(qty)) { reject("non-numeric quantity"); continue; }
    let factor = mapping.defaultFactor;
    if (mapping.fields.unit) {
      const unit = String(row[mapping.fields.unit] ?? "").trim().toUpperCase();
      if (!(unit in mapping.unitFactors)) { reject(`no unit factor for "${unit}"`); continue; }
      factor = mapping.unitFactors[unit];
    }
    const key = `${customerCode}|${sku}|${period}`;
    const e = agg.get(key) ?? { customerCode, sku, period, tons: 0 };
    e.tons += qty * factor; // billing documents include returns/credits as negatives
    agg.set(key, e);
  }
  for (const [k, v] of agg) if (v.tons < 0) { agg.delete(k); reject("net negative quantity for month"); }
  return { rows: [...agg.values()], rejected: [...rejected].map(([reason, count]) => ({ reason, count })) };
}

/** Minimal OData CSDL ($metadata XML) reader — entity types, properties, entity sets. */
export function parseODataMetadata(xml: string): InspectedMetadata {
  const entities: MetadataEntity[] = [];
  const typeRe = /<EntityType\b[^>]*\bName="([^"]+)"[^>]*>([\s\S]*?)<\/EntityType>/g;
  let m: RegExpExecArray | null;
  while ((m = typeRe.exec(xml))) {
    const props: MetadataProperty[] = [];
    const propRe = /<Property\b([^>]*?)\/?>/g;
    let p: RegExpExecArray | null;
    while ((p = propRe.exec(m[2]))) {
      const attr = (n: string) => new RegExp(`\\b${n}="([^"]*)"`).exec(p![1])?.[1];
      const name = attr("Name");
      if (!name) continue;
      props.push({
        name,
        type: attr("Type") ?? "unknown",
        nullable: attr("Nullable") !== "false",
        label: attr("sap:label") ?? undefined,
      });
    }
    entities.push({ name: m[1], properties: props, isParameterEntity: /Parameters?$/i.test(m[1]) });
  }
  const entitySets: { name: string; entityType: string }[] = [];
  const setRe = /<EntitySet\b[^>]*\bName="([^"]+)"[^>]*\bEntityType="([^"]+)"/g;
  while ((m = setRe.exec(xml))) entitySets.push({ name: m[1], entityType: m[2] });
  return { entities, entitySets, requiresParameters: entities.some((e) => e.isParameterEntity) };
}
