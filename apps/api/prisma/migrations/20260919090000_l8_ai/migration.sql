-- L8 — IA assistive (CDC §19) : recherche documentaire plein texte, signaux IA, synthèse quotidienne.

-- Recherche plein texte en français, insensible aux accents (extensions « trusted » de PostgreSQL).
CREATE EXTENSION IF NOT EXISTS "unaccent";
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_ts_config WHERE cfgname = 'sigtaf_fr') THEN
    CREATE TEXT SEARCH CONFIGURATION sigtaf_fr (COPY = french);
    ALTER TEXT SEARCH CONFIGURATION sigtaf_fr ALTER MAPPING FOR hword, hword_part, word WITH unaccent, french_stem;
  END IF;
END $$;

-- AlterEnum
ALTER TYPE "NotificationCategory" ADD VALUE 'SYNTHESE';

-- CreateTable
CREATE TABLE "ai_document_index" (
    "documentId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "dossierId" UUID NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "method" VARCHAR(20) NOT NULL,
    "content" TEXT NOT NULL,
    "tsv" tsvector,
    "indexedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_document_index_pkey" PRIMARY KEY ("documentId")
);

-- CreateTable
CREATE TABLE "ai_signals" (
    "key" VARCHAR(160) NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "dossierId" UUID,
    "severity" VARCHAR(12) NOT NULL,
    "title" TEXT NOT NULL,
    "score" DOUBLE PRECISION,
    "firstSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMPTZ(3),
    "notifiedAt" TIMESTAMPTZ(3),
    "dismissedAt" TIMESTAMPTZ(3),
    "dismissedById" UUID,
    "dismissReason" TEXT,

    CONSTRAINT "ai_signals_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "ai_document_index_dossierId_idx" ON "ai_document_index"("dossierId");

-- CreateIndex
CREATE INDEX "ai_document_index_tsv_idx" ON "ai_document_index" USING GIN ("tsv");

-- CreateIndex
CREATE INDEX "ai_signals_kind_resolvedAt_idx" ON "ai_signals"("kind", "resolvedAt");

-- CreateIndex
CREATE INDEX "ai_signals_dossierId_idx" ON "ai_signals"("dossierId");

-- AddForeignKey
ALTER TABLE "ai_document_index" ADD CONSTRAINT "ai_document_index_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

