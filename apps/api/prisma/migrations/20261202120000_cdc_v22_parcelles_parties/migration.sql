-- CreateEnum
CREATE TYPE "ParcelNature" AS ENUM ('URBAINE', 'PERIURBAINE', 'RURALE');

-- CreateEnum
CREATE TYPE "PartyRole" AS ENUM ('DEMANDEUR', 'PROPRIETAIRE', 'COINDIVISAIRE', 'AYANT_DROIT', 'USUFRUITIER', 'VENDEUR', 'ACQUEREUR', 'MANDATAIRE', 'OCCUPANT', 'RIVERAIN');

-- CreateEnum
CREATE TYPE "PartyProofKind" AS ENUM ('PIECE_IDENTITE', 'ACTE_NOTORIETE', 'JUGEMENT_HEREDITE', 'PROCURATION', 'STATUTS', 'RCCM', 'TITRE_PROPRIETE', 'AUTRE');

-- AlterTable
ALTER TABLE "land_objects" ADD COLUMN     "acdNumber" VARCHAR(60),
ADD COLUMN     "allocationLetter" VARCHAR(80),
ADD COLUMN     "archivaId" VARCHAR(40),
ADD COLUMN     "blockNumber" VARCHAR(30),
ADD COLUMN     "cadastralRef" VARCHAR(80),
ADD COLUMN     "landCertificate" VARCHAR(60),
ADD COLUMN     "legalStatus" TEXT,
ADD COLUMN     "lotNumber" VARCHAR(30),
ADD COLUMN     "nature" "ParcelNature",
ADD COLUMN     "parentId" UUID,
ADD COLUMN     "sourceCrs" VARCHAR(30),
ADD COLUMN     "titleNumber" VARCHAR(60);

-- CreateTable
CREATE TABLE "parties" (
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "type" "ClientType" NOT NULL,
    "name" TEXT NOT NULL,
    "firstName" TEXT,
    "birthDate" DATE,
    "birthPlace" TEXT,
    "idType" VARCHAR(40),
    "idNumber" VARCHAR(60),
    "phone" VARCHAR(40),
    "email" TEXT,
    "address" TEXT,
    "clientId" UUID,
    "notes" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "deactivatedAt" TIMESTAMPTZ(3),

    CONSTRAINT "parties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dossier_parties" (
    "id" UUID NOT NULL,
    "dossierId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "role" "PartyRole" NOT NULL,
    "landObjectId" UUID,
    "share" VARCHAR(20),
    "representsId" UUID,
    "notes" TEXT,
    "addedById" UUID NOT NULL,
    "addedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMPTZ(3),
    "removedById" UUID,
    "removeReason" TEXT,

    CONSTRAINT "dossier_parties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "party_proofs" (
    "id" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "dossierPartyId" UUID,
    "kind" "PartyProofKind" NOT NULL,
    "reference" VARCHAR(120),
    "issuedAt" DATE,
    "validUntil" DATE,
    "documentVersionId" UUID,
    "verifiedAt" TIMESTAMPTZ(3),
    "verifiedById" UUID,
    "comment" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "party_proofs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "parties_code_key" ON "parties"("code");

-- CreateIndex
CREATE INDEX "parties_name_idx" ON "parties"("name");

-- CreateIndex
CREATE INDEX "parties_phone_idx" ON "parties"("phone");

-- CreateIndex
CREATE INDEX "parties_idNumber_idx" ON "parties"("idNumber");

-- CreateIndex
CREATE INDEX "dossier_parties_dossierId_removedAt_idx" ON "dossier_parties"("dossierId", "removedAt");

-- CreateIndex
CREATE INDEX "dossier_parties_partyId_idx" ON "dossier_parties"("partyId");

-- CreateIndex
CREATE INDEX "dossier_parties_landObjectId_idx" ON "dossier_parties"("landObjectId");

-- CreateIndex
CREATE INDEX "party_proofs_partyId_idx" ON "party_proofs"("partyId");

-- CreateIndex
CREATE INDEX "party_proofs_dossierPartyId_idx" ON "party_proofs"("dossierPartyId");

-- CreateIndex
CREATE UNIQUE INDEX "land_objects_archivaId_key" ON "land_objects"("archivaId");

-- CreateIndex
CREATE INDEX "land_objects_titleNumber_idx" ON "land_objects"("titleNumber");

-- CreateIndex
CREATE INDEX "land_objects_acdNumber_idx" ON "land_objects"("acdNumber");

-- CreateIndex
CREATE INDEX "land_objects_landCertificate_idx" ON "land_objects"("landCertificate");

-- CreateIndex
CREATE INDEX "land_objects_parentId_idx" ON "land_objects"("parentId");

-- AddForeignKey
ALTER TABLE "land_objects" ADD CONSTRAINT "land_objects_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "land_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parties" ADD CONSTRAINT "parties_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parties" ADD CONSTRAINT "parties_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_parties" ADD CONSTRAINT "dossier_parties_dossierId_fkey" FOREIGN KEY ("dossierId") REFERENCES "dossiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_parties" ADD CONSTRAINT "dossier_parties_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_parties" ADD CONSTRAINT "dossier_parties_landObjectId_fkey" FOREIGN KEY ("landObjectId") REFERENCES "land_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_parties" ADD CONSTRAINT "dossier_parties_representsId_fkey" FOREIGN KEY ("representsId") REFERENCES "parties"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_parties" ADD CONSTRAINT "dossier_parties_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_parties" ADD CONSTRAINT "dossier_parties_removedById_fkey" FOREIGN KEY ("removedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_proofs" ADD CONSTRAINT "party_proofs_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_proofs" ADD CONSTRAINT "party_proofs_dossierPartyId_fkey" FOREIGN KEY ("dossierPartyId") REFERENCES "dossier_parties"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_proofs" ADD CONSTRAINT "party_proofs_documentVersionId_fkey" FOREIGN KEY ("documentVersionId") REFERENCES "document_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_proofs" ADD CONSTRAINT "party_proofs_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_proofs" ADD CONSTRAINT "party_proofs_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Identifiant ARCHIVA des fiches parcelles existantes (EF-FO-01) : PAR-AAAA-NNNNNN, dans l'ordre de création.
UPDATE land_objects lo SET "archivaId" = 'PAR-' || to_char(lo."createdAt", 'YYYY') || '-' || lpad(n.rn::text, 6, '0')
FROM (SELECT id, row_number() OVER (ORDER BY "createdAt", id) AS rn FROM land_objects) n
WHERE n.id = lo.id AND lo."archivaId" IS NULL;
INSERT INTO reference_sequences ("key", "lastValue") SELECT 'PARCEL', count(*) FROM land_objects HAVING count(*) > 0
ON CONFLICT ("key") DO UPDATE SET "lastValue" = GREATEST(reference_sequences."lastValue", EXCLUDED."lastValue");

-- Références officielles déduites de la référence libre (« TF 12345 de … », « ACD 123 »…).
UPDATE land_objects SET "titleNumber" = substring(reference from '(?i)\mTF\s*(?:n[°o]\s*)?([0-9][0-9A-Za-z/-]*)') WHERE "titleNumber" IS NULL AND reference ~* '\mTF\s*(n[°o]\s*)?[0-9]';
UPDATE land_objects SET "acdNumber" = substring(reference from '(?i)\mACD\s*(?:n[°o]\s*)?([0-9][0-9A-Za-z/-]*)') WHERE "acdNumber" IS NULL AND reference ~* '\mACD\s*(n[°o]\s*)?[0-9]';