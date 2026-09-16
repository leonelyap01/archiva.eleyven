-- CreateEnum
CREATE TYPE "LandObjectType" AS ENUM ('PARCELLE', 'LOT', 'ILOT', 'EMPRISE', 'POINT', 'AUTRE');

-- CreateEnum
CREATE TYPE "LandObjectRole" AS ENUM ('PRINCIPAL', 'VOISIN', 'RESULTAT', 'REFERENCE');

-- CreateEnum
CREATE TYPE "MapLayerType" AS ENUM ('XYZ', 'WMS', 'WMTS', 'GEOJSON');

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "landObjectId" UUID;

-- CreateTable
CREATE TABLE "land_objects" (
    "id" UUID NOT NULL,
    "reference" VARCHAR(80) NOT NULL,
    "type" "LandObjectType" NOT NULL DEFAULT 'PARCELLE',
    "name" TEXT,
    "region" TEXT,
    "department" TEXT,
    "district" TEXT,
    "locality" TEXT,
    "declaredAreaSqm" DECIMAL(14,2),
    "computedAreaSqm" DECIMAL(14,2),
    "perimeterM" DECIMAL(12,2),
    "centroidLat" DECIMAL(10,7),
    "centroidLng" DECIMAL(10,7),
    "geom" geometry(Geometry, 4326),
    "currentVersion" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "archivedAt" TIMESTAMPTZ(3),
    "archivedById" UUID,
    "archiveReason" TEXT,

    CONSTRAINT "land_objects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "land_geometry_versions" (
    "id" UUID NOT NULL,
    "landObjectId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "geom" geometry(Geometry, 4326),
    "geojson" JSONB NOT NULL,
    "geometryType" VARCHAR(30) NOT NULL,
    "areaSqm" DECIMAL(14,2),
    "perimeterM" DECIMAL(12,2),
    "source" TEXT,
    "comment" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "land_geometry_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dossier_land_objects" (
    "dossierId" UUID NOT NULL,
    "landObjectId" UUID NOT NULL,
    "role" "LandObjectRole" NOT NULL DEFAULT 'PRINCIPAL',
    "linkedById" UUID NOT NULL,
    "linkedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dossier_land_objects_pkey" PRIMARY KEY ("dossierId","landObjectId")
);

-- CreateTable
CREATE TABLE "map_layers" (
    "id" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" TEXT NOT NULL,
    "type" "MapLayerType" NOT NULL DEFAULT 'XYZ',
    "url" TEXT NOT NULL,
    "attribution" TEXT,
    "isBaseLayer" BOOLEAN NOT NULL DEFAULT true,
    "opacity" DECIMAL(3,2) NOT NULL DEFAULT 1,
    "position" INTEGER NOT NULL DEFAULT 0,
    "minZoom" INTEGER,
    "maxZoom" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "map_layers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "land_objects_reference_idx" ON "land_objects"("reference");

-- CreateIndex
CREATE INDEX "land_objects_archivedAt_idx" ON "land_objects"("archivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "land_geometry_versions_landObjectId_version_key" ON "land_geometry_versions"("landObjectId", "version");

-- CreateIndex
CREATE INDEX "dossier_land_objects_landObjectId_idx" ON "dossier_land_objects"("landObjectId");

-- CreateIndex
CREATE UNIQUE INDEX "map_layers_code_key" ON "map_layers"("code");

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_landObjectId_fkey" FOREIGN KEY ("landObjectId") REFERENCES "land_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "land_objects" ADD CONSTRAINT "land_objects_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "land_objects" ADD CONSTRAINT "land_objects_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "land_geometry_versions" ADD CONSTRAINT "land_geometry_versions_landObjectId_fkey" FOREIGN KEY ("landObjectId") REFERENCES "land_objects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "land_geometry_versions" ADD CONSTRAINT "land_geometry_versions_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_land_objects" ADD CONSTRAINT "dossier_land_objects_dossierId_fkey" FOREIGN KEY ("dossierId") REFERENCES "dossiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_land_objects" ADD CONSTRAINT "dossier_land_objects_landObjectId_fkey" FOREIGN KEY ("landObjectId") REFERENCES "land_objects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_land_objects" ADD CONSTRAINT "dossier_land_objects_linkedById_fkey" FOREIGN KEY ("linkedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================================
-- SIGTAF L6 — index spatiaux (recherche par zone, CDC §16)
-- ============================================================================
CREATE INDEX "land_objects_geom_idx" ON "land_objects" USING GIST ("geom");
CREATE INDEX "land_geometry_versions_geom_idx" ON "land_geometry_versions" USING GIST ("geom");
