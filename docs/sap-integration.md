# SAP Datasphere integration

The integration is **disabled by default**. It is a separate, server-side ingestion path that uses the SAP Datasphere OData consumption APIs.

It does not use, wrap or modify Kingspan's Power BI custom connector (`SapDataWarehouseCloudConnector.Contents(...)`). That connector runs inside Power BI and is not a Python or Node package.

## Components

| File | Role |
|---|---|
| `lib/sap/datasphere.ts` | OAuth client-credentials token (cached), `$metadata` retrieval, paged reads |
| `lib/sap/mapping.ts` | OData CSDL parser, explicit field-mapping schema, metadata validation, row mapping, unit conversion |
| `app/api/data-sources/*` | list and configure sources, inspect metadata, sync (dry run by default) |
| `DataSourceConfiguration` (Prisma) | per-model configuration, cached metadata, last sync status. **No secrets stored.** |

The seed registers the known candidate models, all disabled:

| Model | Initial target | Note |
|---|---|---|
| `SAP_SD_RL_BillingDocumentItem_V2` | DEMAND | billed quantity history |
| `SAP_SD_RL_SalesDocumentItem_V2` | DEMAND | order-intake view |
| `LO_RL_AM_Customer_MD` | CUSTOMER_LOCATION | ship-to geography |
| `KRW_NA_SM_NET_MARGIN` | FINANCIAL | cost-to-serve validation |

Inventory, warehouse, plant, delivery and material models can be added as further rows. Currently **only the DEMAND target has an ingestion implementation**; other targets return HTTP 501 with an explanation.

## Configuration

```env
SAP_DATASPHERE_ENABLED="true"
SAP_DATASPHERE_HOST="https://<tenant>.<region>.hcs.cloud.sap"
SAP_DATASPHERE_TOKEN_URL="https://<tenant>.authentication.<region>.hana.ondemand.com/oauth/token"
SAP_DATASPHERE_CLIENT_ID="…"
SAP_DATASPHERE_CLIENT_SECRET="…"
SAP_DATASPHERE_SPACE="<space technical name>"
```

Confirm with the Datasphere administrators that an OAuth client exists with API access to the space, and that the models are exposed for consumption. Some tenants allow only authorization-code (user) flows for consumption APIs. In that case `token()` in `lib/sap/datasphere.ts` is the single place to change.

## Workflow (Data Management → Data sources)

1. **Enable** the source and set the space (otherwise the default from the environment is used).
2. **Inspect** reads `{host}/api/v1/dwc/consumption/{analytical|relational}/{space}/{asset}/$metadata`. It caches entity sets, properties, types and labels, and whether the model declares **input parameters**. Nothing is assumed about field names.
3. **Map** fields explicitly. A DEMAND mapping looks like this; the field names come from the inspected metadata:

   ```json
   {
     "entitySet": "<entity set from $metadata>",
     "fields": { "customerCode": "<field>", "sku": "<field>", "period": "<date field>", "quantity": "<field>", "unit": "<UoM field>" },
     "unitFactors": { "TO": 1.10231, "KG": 0.00110231 },
     "customerCodeMap": { "<SAP sold-to / ship-to>": "CUS-…" },
     "skuMap": { "<material>": "TPO-MEM" },
     "filter": "<optional OData $filter, e.g. sales organisation>",
     "parameters": { "<input parameter>": "<value>" }
   }
   ```

   `unitFactors` convert to **short tons**; for example, metric tonnes (`TO`) × 1.10231. Rows with an unmapped unit are rejected and counted, never guessed.
4. **Dry run** (the default) pages through the entity set using `$top`/`$skip` and follows `@odata.nextLink` or `__next`. It maps and validates rows and reports the source row count, mapped customer × SKU × month records, rejection reasons with counts, and a sample. Nothing is written.
5. **Sync** with `{"dryRun": false}` upserts `Demand` by (customer, product, month) with `provenance = SAP_DATASPHERE`. Billing credits and returns net out within each month. Nothing else is deleted.

Validation before writing:

- the mapping is checked against `$metadata` (entity set and every mapped field must exist)
- required input parameters must be supplied
- customer and SKU codes must exist in master data, via the optional value maps
- periods must parse (`YYYY-MM-DD`, `YYYYMMDD`, `YYYY-MM`, or OData v2 `/Date(ms)/`)
- quantities must be numeric

## Open items to confirm with Kingspan SAP owners

- Exact entity sets, field names and input parameters of each model (use **Inspect**).
- Which model is the demand source of record (billing vs. sales orders) and which date to use (billing, requested delivery, goods issue).
- How SAP customer and ship-to numbers map to demand regions. A geography mapping from `LO_RL_AM_Customer_MD` (ship-to postal code → region) is the natural next ingestion target.
- How SAP materials map to the planning product families used here.
- Units of measure per material, and the conversion of pieces or rolls to weight.
