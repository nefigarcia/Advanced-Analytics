-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "FacilityStatus" AS ENUM ('EXISTING', 'CANDIDATE', 'CLOSED');

-- CreateEnum
CREATE TYPE "DataProvenance" AS ENUM ('SYNTHETIC', 'SAP_DATASPHERE', 'MANUAL', 'IMPORT');

-- CreateEnum
CREATE TYPE "TransportMode" AS ENUM ('TRUCK_FTL', 'TRUCK_LTL', 'RAIL', 'INTERMODAL');

-- CreateEnum
CREATE TYPE "LegType" AS ENUM ('INBOUND', 'OUTBOUND');

-- CreateEnum
CREATE TYPE "ScenarioType" AS ENUM ('BASELINE', 'NEW_WAREHOUSE', 'DEMAND_GROWTH', 'FREIGHT_INFLATION', 'CAPACITY_REDUCTION', 'OPTIMIZED_EXPANSION', 'CUSTOM');

-- CreateEnum
CREATE TYPE "ScenarioStatus" AS ENUM ('DRAFT', 'READY', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "RunStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'TIMED_OUT');

-- CreateEnum
CREATE TYPE "DataSourceType" AS ENUM ('SAP_DATASPHERE', 'CSV_UPLOAD', 'SYNTHETIC');

-- CreateTable
CREATE TABLE "FacilityType" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isDistribution" BOOLEAN NOT NULL DEFAULT false,
    "isProduction" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FacilityType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Facility" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "facilityTypeId" TEXT NOT NULL,
    "status" "FacilityStatus" NOT NULL,
    "city" TEXT NOT NULL,
    "state" VARCHAR(2) NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "mustRemainOpen" BOOLEAN NOT NULL DEFAULT false,
    "provenance" "DataProvenance" NOT NULL DEFAULT 'SYNTHETIC',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Facility_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "family" TEXT NOT NULL,
    "unitOfMeasure" TEXT NOT NULL DEFAULT 'ton',
    "unitValueUsdPerTon" DOUBLE PRECISION NOT NULL,
    "tonsPerPallet" DOUBLE PRECISION NOT NULL DEFAULT 0.9,
    "provenance" "DataProvenance" NOT NULL DEFAULT 'SYNTHETIC',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerLocation" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "region" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "state" VARCHAR(2) NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "provenance" "DataProvenance" NOT NULL DEFAULT 'SYNTHETIC',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerLocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Demand" (
    "id" TEXT NOT NULL,
    "customerLocationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "quantityTons" DOUBLE PRECISION NOT NULL,
    "provenance" "DataProvenance" NOT NULL DEFAULT 'SYNTHETIC',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Demand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FacilityProduct" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FacilityProduct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransportationLane" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "originFacilityId" TEXT NOT NULL,
    "destinationFacilityId" TEXT,
    "destinationCustomerId" TEXT,
    "legType" "LegType" NOT NULL,
    "mode" "TransportMode" NOT NULL DEFAULT 'TRUCK_FTL',
    "isAllowed" BOOLEAN NOT NULL DEFAULT true,
    "distanceMilesOverride" DOUBLE PRECISION,
    "transitDaysOverride" DOUBLE PRECISION,
    "notes" TEXT,
    "provenance" "DataProvenance" NOT NULL DEFAULT 'SYNTHETIC',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TransportationLane_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FreightRate" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "laneId" TEXT,
    "legType" "LegType" NOT NULL,
    "mode" "TransportMode" NOT NULL DEFAULT 'TRUCK_FTL',
    "ratePerTonMileUsd" DOUBLE PRECISION NOT NULL,
    "fixedPerTonUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "fuelSurchargePct" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "provenance" "DataProvenance" NOT NULL DEFAULT 'SYNTHETIC',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FreightRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FacilityCost" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "fixedAnnualCostUsd" DOUBLE PRECISION NOT NULL,
    "handlingCostPerTonUsd" DOUBLE PRECISION NOT NULL,
    "openingCapexUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "closingCostUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "effectiveFrom" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FacilityCost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FacilityCapacity" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "productId" TEXT,
    "throughputTonsPerYear" DOUBLE PRECISION NOT NULL,
    "storageTons" DOUBLE PRECISION,
    "dockDoors" INTEGER,
    "effectiveFrom" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FacilityCapacity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Inventory" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "asOfDate" DATE NOT NULL,
    "onHandTons" DOUBLE PRECISION NOT NULL,
    "safetyStockTons" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "targetDaysOfCover" DOUBLE PRECISION NOT NULL DEFAULT 21,
    "provenance" "DataProvenance" NOT NULL DEFAULT 'SYNTHETIC',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Inventory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Scenario" (
    "id" TEXT NOT NULL,
    "slug" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "type" "ScenarioType" NOT NULL DEFAULT 'CUSTOM',
    "status" "ScenarioStatus" NOT NULL DEFAULT 'DRAFT',
    "isExample" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Scenario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScenarioParameter" (
    "id" TEXT NOT NULL,
    "scenarioId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScenarioParameter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OptimizationRun" (
    "id" TEXT NOT NULL,
    "scenarioId" TEXT NOT NULL,
    "status" "RunStatus" NOT NULL DEFAULT 'QUEUED',
    "solverStatus" TEXT,
    "solverName" TEXT,
    "isOptimal" BOOLEAN,
    "objectiveValueUsd" DOUBLE PRECISION,
    "bestBoundUsd" DOUBLE PRECISION,
    "relativeGap" DOUBLE PRECISION,
    "solveTimeMs" INTEGER,
    "totalAnnualCostUsd" DOUBLE PRECISION,
    "costBreakdown" JSONB,
    "kpis" JSONB,
    "facilityResults" JSONB,
    "unmetDemand" JSONB,
    "warnings" JSONB,
    "errorMessage" TEXT,
    "inputSnapshot" JSONB NOT NULL,
    "parameterSnapshot" JSONB NOT NULL,
    "inputHash" TEXT NOT NULL,
    "computeVersion" TEXT,
    "queuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "timeoutAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OptimizationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OptimizationAllocation" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "legType" "LegType" NOT NULL,
    "originFacilityId" TEXT,
    "originCode" TEXT NOT NULL,
    "destinationCode" TEXT NOT NULL,
    "destinationCustomerId" TEXT,
    "productId" TEXT,
    "productSku" TEXT NOT NULL,
    "quantityTons" DOUBLE PRECISION NOT NULL,
    "distanceMiles" DOUBLE PRECISION NOT NULL,
    "transitDays" DOUBLE PRECISION NOT NULL,
    "transportCostUsd" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OptimizationAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SimulationRun" (
    "id" TEXT NOT NULL,
    "scenarioId" TEXT,
    "facilityId" TEXT,
    "facilityCode" TEXT,
    "name" TEXT,
    "status" "RunStatus" NOT NULL DEFAULT 'QUEUED',
    "parameters" JSONB NOT NULL,
    "replications" INTEGER NOT NULL,
    "baseSeed" INTEGER NOT NULL,
    "confidenceLevel" DOUBLE PRECISION NOT NULL,
    "summary" JSONB,
    "timeSeries" JSONB,
    "warnings" JSONB,
    "errorMessage" TEXT,
    "computeVersion" TEXT,
    "runtimeMs" INTEGER,
    "queuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "timeoutAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SimulationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SimulationResult" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "replication" INTEGER NOT NULL,
    "seed" INTEGER NOT NULL,
    "metrics" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SimulationResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ForecastRun" (
    "id" TEXT NOT NULL,
    "scenarioId" TEXT,
    "name" TEXT,
    "status" "RunStatus" NOT NULL DEFAULT 'QUEUED',
    "horizonMonths" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "annualGrowthPct" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "intervalLevel" DOUBLE PRECISION NOT NULL DEFAULT 0.8,
    "holdoutMonths" INTEGER NOT NULL,
    "parameters" JSONB NOT NULL,
    "validation" JSONB,
    "summary" JSONB,
    "warnings" JSONB,
    "errorMessage" TEXT,
    "inputHash" TEXT NOT NULL,
    "computeVersion" TEXT,
    "runtimeMs" INTEGER,
    "queuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "timeoutAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ForecastRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ForecastResult" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "customerLocationId" TEXT,
    "customerCode" TEXT NOT NULL,
    "productId" TEXT,
    "productSku" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "forecastTons" DOUBLE PRECISION NOT NULL,
    "lowerTons" DOUBLE PRECISION NOT NULL,
    "upperTons" DOUBLE PRECISION NOT NULL,
    "method" TEXT NOT NULL,

    CONSTRAINT "ForecastResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DataSourceConfiguration" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sourceType" "DataSourceType" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "spaceId" TEXT,
    "assetName" TEXT,
    "targetEntity" TEXT NOT NULL,
    "fieldMappings" JSONB,
    "metadataCache" JSONB,
    "pageSize" INTEGER NOT NULL DEFAULT 5000,
    "lastInspectedAt" TIMESTAMP(3),
    "lastSyncAt" TIMESTAMP(3),
    "lastSyncStatus" TEXT,
    "lastSyncMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DataSourceConfiguration_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FacilityType_code_key" ON "FacilityType"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Facility_code_key" ON "Facility"("code");

-- CreateIndex
CREATE INDEX "Facility_facilityTypeId_idx" ON "Facility"("facilityTypeId");

-- CreateIndex
CREATE INDEX "Facility_status_idx" ON "Facility"("status");

-- CreateIndex
CREATE UNIQUE INDEX "Product_sku_key" ON "Product"("sku");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerLocation_code_key" ON "CustomerLocation"("code");

-- CreateIndex
CREATE INDEX "CustomerLocation_region_idx" ON "CustomerLocation"("region");

-- CreateIndex
CREATE INDEX "Demand_periodStart_idx" ON "Demand"("periodStart");

-- CreateIndex
CREATE INDEX "Demand_productId_periodStart_idx" ON "Demand"("productId", "periodStart");

-- CreateIndex
CREATE UNIQUE INDEX "Demand_customerLocationId_productId_periodStart_key" ON "Demand"("customerLocationId", "productId", "periodStart");

-- CreateIndex
CREATE UNIQUE INDEX "FacilityProduct_facilityId_productId_key" ON "FacilityProduct"("facilityId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX "TransportationLane_code_key" ON "TransportationLane"("code");

-- CreateIndex
CREATE INDEX "TransportationLane_originFacilityId_idx" ON "TransportationLane"("originFacilityId");

-- CreateIndex
CREATE INDEX "TransportationLane_destinationFacilityId_idx" ON "TransportationLane"("destinationFacilityId");

-- CreateIndex
CREATE INDEX "TransportationLane_destinationCustomerId_idx" ON "TransportationLane"("destinationCustomerId");

-- CreateIndex
CREATE UNIQUE INDEX "FreightRate_code_key" ON "FreightRate"("code");

-- CreateIndex
CREATE INDEX "FreightRate_legType_mode_effectiveFrom_idx" ON "FreightRate"("legType", "mode", "effectiveFrom");

-- CreateIndex
CREATE INDEX "FreightRate_laneId_idx" ON "FreightRate"("laneId");

-- CreateIndex
CREATE UNIQUE INDEX "FacilityCost_facilityId_effectiveFrom_key" ON "FacilityCost"("facilityId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "FacilityCapacity_facilityId_productId_effectiveFrom_idx" ON "FacilityCapacity"("facilityId", "productId", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "Inventory_facilityId_productId_asOfDate_key" ON "Inventory"("facilityId", "productId", "asOfDate");

-- CreateIndex
CREATE UNIQUE INDEX "Scenario_slug_key" ON "Scenario"("slug");

-- CreateIndex
CREATE INDEX "Scenario_status_idx" ON "Scenario"("status");

-- CreateIndex
CREATE UNIQUE INDEX "ScenarioParameter_scenarioId_key_key" ON "ScenarioParameter"("scenarioId", "key");

-- CreateIndex
CREATE INDEX "OptimizationRun_scenarioId_createdAt_idx" ON "OptimizationRun"("scenarioId", "createdAt");

-- CreateIndex
CREATE INDEX "OptimizationRun_status_idx" ON "OptimizationRun"("status");

-- CreateIndex
CREATE INDEX "OptimizationAllocation_runId_legType_idx" ON "OptimizationAllocation"("runId", "legType");

-- CreateIndex
CREATE INDEX "OptimizationAllocation_originCode_idx" ON "OptimizationAllocation"("originCode");

-- CreateIndex
CREATE INDEX "SimulationRun_scenarioId_createdAt_idx" ON "SimulationRun"("scenarioId", "createdAt");

-- CreateIndex
CREATE INDEX "SimulationRun_status_idx" ON "SimulationRun"("status");

-- CreateIndex
CREATE UNIQUE INDEX "SimulationResult_runId_replication_key" ON "SimulationResult"("runId", "replication");

-- CreateIndex
CREATE INDEX "ForecastRun_status_idx" ON "ForecastRun"("status");

-- CreateIndex
CREATE INDEX "ForecastRun_createdAt_idx" ON "ForecastRun"("createdAt");

-- CreateIndex
CREATE INDEX "ForecastResult_runId_periodStart_idx" ON "ForecastResult"("runId", "periodStart");

-- CreateIndex
CREATE UNIQUE INDEX "ForecastResult_runId_customerCode_productSku_periodStart_key" ON "ForecastResult"("runId", "customerCode", "productSku", "periodStart");

-- CreateIndex
CREATE UNIQUE INDEX "DataSourceConfiguration_name_key" ON "DataSourceConfiguration"("name");

-- AddForeignKey
ALTER TABLE "Facility" ADD CONSTRAINT "Facility_facilityTypeId_fkey" FOREIGN KEY ("facilityTypeId") REFERENCES "FacilityType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Demand" ADD CONSTRAINT "Demand_customerLocationId_fkey" FOREIGN KEY ("customerLocationId") REFERENCES "CustomerLocation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Demand" ADD CONSTRAINT "Demand_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacilityProduct" ADD CONSTRAINT "FacilityProduct_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacilityProduct" ADD CONSTRAINT "FacilityProduct_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransportationLane" ADD CONSTRAINT "TransportationLane_originFacilityId_fkey" FOREIGN KEY ("originFacilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransportationLane" ADD CONSTRAINT "TransportationLane_destinationFacilityId_fkey" FOREIGN KEY ("destinationFacilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransportationLane" ADD CONSTRAINT "TransportationLane_destinationCustomerId_fkey" FOREIGN KEY ("destinationCustomerId") REFERENCES "CustomerLocation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FreightRate" ADD CONSTRAINT "FreightRate_laneId_fkey" FOREIGN KEY ("laneId") REFERENCES "TransportationLane"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacilityCost" ADD CONSTRAINT "FacilityCost_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacilityCapacity" ADD CONSTRAINT "FacilityCapacity_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacilityCapacity" ADD CONSTRAINT "FacilityCapacity_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Inventory" ADD CONSTRAINT "Inventory_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Inventory" ADD CONSTRAINT "Inventory_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScenarioParameter" ADD CONSTRAINT "ScenarioParameter_scenarioId_fkey" FOREIGN KEY ("scenarioId") REFERENCES "Scenario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OptimizationRun" ADD CONSTRAINT "OptimizationRun_scenarioId_fkey" FOREIGN KEY ("scenarioId") REFERENCES "Scenario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OptimizationAllocation" ADD CONSTRAINT "OptimizationAllocation_runId_fkey" FOREIGN KEY ("runId") REFERENCES "OptimizationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OptimizationAllocation" ADD CONSTRAINT "OptimizationAllocation_originFacilityId_fkey" FOREIGN KEY ("originFacilityId") REFERENCES "Facility"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OptimizationAllocation" ADD CONSTRAINT "OptimizationAllocation_destinationCustomerId_fkey" FOREIGN KEY ("destinationCustomerId") REFERENCES "CustomerLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OptimizationAllocation" ADD CONSTRAINT "OptimizationAllocation_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SimulationRun" ADD CONSTRAINT "SimulationRun_scenarioId_fkey" FOREIGN KEY ("scenarioId") REFERENCES "Scenario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SimulationRun" ADD CONSTRAINT "SimulationRun_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SimulationResult" ADD CONSTRAINT "SimulationResult_runId_fkey" FOREIGN KEY ("runId") REFERENCES "SimulationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ForecastRun" ADD CONSTRAINT "ForecastRun_scenarioId_fkey" FOREIGN KEY ("scenarioId") REFERENCES "Scenario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ForecastResult" ADD CONSTRAINT "ForecastResult_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ForecastRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ForecastResult" ADD CONSTRAINT "ForecastResult_customerLocationId_fkey" FOREIGN KEY ("customerLocationId") REFERENCES "CustomerLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ForecastResult" ADD CONSTRAINT "ForecastResult_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

