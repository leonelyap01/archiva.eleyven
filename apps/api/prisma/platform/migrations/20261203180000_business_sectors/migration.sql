-- CreateEnum: BusinessSector (ARCHIVA v2.2 multi-métiers)
CREATE TYPE "BusinessSector" AS ENUM ('FONCIER', 'BTP_ARCHITECTURE', 'NOTARIAT_JURIDIQUE', 'GENERIQUE');

-- AlterTable: tenants (default FONCIER preserves all existing land-surveying cabinets)
ALTER TABLE "tenants"
    ADD COLUMN "sector" "BusinessSector" NOT NULL DEFAULT 'FONCIER';
