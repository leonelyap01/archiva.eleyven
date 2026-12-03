-- AlterTable: users (SEC-01 MFA TOTP + recovery codes)
ALTER TABLE "users"
    ADD COLUMN "mfaEnabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "mfaSecretEnc" TEXT,
    ADD COLUMN "mfaRecoveryHashes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "mfaEnabledAt" TIMESTAMPTZ(3);

-- AlterTable: document_versions (PDF/A compliance check)
ALTER TABLE "document_versions"
    ADD COLUMN "pdfACompliant" BOOLEAN,
    ADD COLUMN "pdfAConformance" VARCHAR(20);

-- CreateTable: holidays (ADM-CB-06 Calendrier des jours fériés ivoiriens)
CREATE TABLE "holidays" (
    "id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "category" VARCHAR(20) NOT NULL DEFAULT 'NATIONAL',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "holidays_pkey" PRIMARY KEY ("id")
);

-- CreateTable: archive_packages (Archivage probant : bordereau de versement BV-AAAA-NNNNN)
CREATE TABLE "archive_packages" (
    "id" UUID NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "dossierId" UUID NOT NULL,
    "sealedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sealedById" UUID,
    "retentionYears" INTEGER NOT NULL DEFAULT 30,
    "retentionUntil" TIMESTAMPTZ(3),
    "documentCount" INTEGER NOT NULL DEFAULT 0,
    "pdfCount" INTEGER NOT NULL DEFAULT 0,
    "pdfACompliantCount" INTEGER NOT NULL DEFAULT 0,
    "lastEventSeq" BIGINT,
    "lastEventHash" CHAR(64),
    "manifest" JSONB NOT NULL,
    "manifestSha256" CHAR(64) NOT NULL,
    "notes" TEXT,

    CONSTRAINT "archive_packages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "holidays_date_key" ON "holidays"("date");
CREATE INDEX "holidays_active_date_idx" ON "holidays"("active", "date");
CREATE UNIQUE INDEX "archive_packages_number_key" ON "archive_packages"("number");
CREATE UNIQUE INDEX "archive_packages_dossierId_key" ON "archive_packages"("dossierId");

-- AddForeignKey
ALTER TABLE "archive_packages" ADD CONSTRAINT "archive_packages_dossierId_fkey" FOREIGN KEY ("dossierId") REFERENCES "dossiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "archive_packages" ADD CONSTRAINT "archive_packages_sealedById_fkey" FOREIGN KEY ("sealedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
