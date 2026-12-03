-- CDC ARCHIVA v2.2 §29.3 / §29.4 : jalons externes (EF-SY-13 à 15) et bordereaux de transmission (EF-SY-09 à 12).

-- CreateEnum
CREATE TYPE "MilestoneStatus" AS ENUM ('A_DEPOSER', 'DEPOSE', 'EN_INSTRUCTION', 'COMPLEMENT_DEMANDE', 'AVIS_FAVORABLE', 'AVIS_DEFAVORABLE', 'DELIVRE', 'REJETE', 'EN_RECOURS', 'ABANDONNE');

-- CreateEnum
CREATE TYPE "TransmittalStatus" AS ENUM ('PREPARE', 'EMIS', 'RECU', 'EN_EXAMEN', 'ACCEPTE', 'ACCEPTE_RESERVES', 'REFUSE', 'CLOS', 'ANNULE');

-- CreateEnum
CREATE TYPE "TransmittalChannel" AS ENUM ('PLATEFORME', 'LIEN_SECURISE', 'DEPOT_PHYSIQUE', 'COURRIER', 'EMAIL');

-- CreateEnum
CREATE TYPE "TransmittalReserveStatus" AS ENUM ('OUVERTE', 'CORRIGEE', 'LEVEE');

-- CreateTable
CREATE TABLE "external_milestones" (
    "id" UUID NOT NULL,
    "dossierId" UUID NOT NULL,
    "landObjectId" UUID,
    "code" VARCHAR(20),
    "object" TEXT NOT NULL,
    "organization" TEXT NOT NULL,
    "service" TEXT,
    "externalRef" VARCHAR(120),
    "status" "MilestoneStatus" NOT NULL DEFAULT 'A_DEPOSER',
    "blocking" BOOLEAN NOT NULL DEFAULT true,
    "depositedAt" TIMESTAMPTZ(3),
    "legalDelayDays" INTEGER,
    "dueAt" TIMESTAMPTZ(3),
    "depositedVersionIds" UUID[],
    "decision" TEXT,
    "decisionRef" VARCHAR(120),
    "decisionAt" TIMESTAMPTZ(3),
    "decisionVersionId" UUID,
    "notes" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "closedAt" TIMESTAMPTZ(3),

    CONSTRAINT "external_milestones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "external_milestone_events" (
    "id" UUID NOT NULL,
    "milestoneId" UUID NOT NULL,
    "fromStatus" "MilestoneStatus",
    "toStatus" "MilestoneStatus" NOT NULL,
    "comment" TEXT,
    "actorId" UUID,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "external_milestone_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transmittals" (
    "id" UUID NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "dossierId" UUID NOT NULL,
    "milestoneId" UUID,
    "kind" VARCHAR(30) NOT NULL,
    "subject" TEXT NOT NULL,
    "recipientName" TEXT NOT NULL,
    "recipientOrg" TEXT,
    "recipientEmail" TEXT,
    "recipientUserId" UUID,
    "channel" "TransmittalChannel" NOT NULL DEFAULT 'DEPOT_PHYSIQUE',
    "status" "TransmittalStatus" NOT NULL DEFAULT 'PREPARE',
    "responseDays" INTEGER,
    "dueAt" TIMESTAMPTZ(3),
    "issuedAt" TIMESTAMPTZ(3),
    "issuedById" UUID,
    "receivedAt" TIMESTAMPTZ(3),
    "receiptRef" VARCHAR(120),
    "receiptVersionId" UUID,
    "reviewStartedAt" TIMESTAMPTZ(3),
    "decidedAt" TIMESTAMPTZ(3),
    "decisionComment" TEXT,
    "closedAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),
    "cancelReason" TEXT,
    "replacesId" UUID,
    "reminderCount" INTEGER NOT NULL DEFAULT 0,
    "lastReminderAt" TIMESTAMPTZ(3),
    "escalatedAt" TIMESTAMPTZ(3),
    "verificationCode" VARCHAR(20) NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "transmittals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transmittal_items" (
    "id" UUID NOT NULL,
    "transmittalId" UUID NOT NULL,
    "documentVersionId" UUID NOT NULL,
    "label" TEXT,
    "sha256" CHAR(64),
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "transmittal_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transmittal_reserves" (
    "id" UUID NOT NULL,
    "transmittalId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "status" "TransmittalReserveStatus" NOT NULL DEFAULT 'OUVERTE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correctedAt" TIMESTAMPTZ(3),
    "correction" TEXT,
    "liftedAt" TIMESTAMPTZ(3),
    "liftedById" UUID,

    CONSTRAINT "transmittal_reserves_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "external_milestones_dossierId_status_idx" ON "external_milestones"("dossierId", "status");

-- CreateIndex
CREATE INDEX "external_milestones_landObjectId_idx" ON "external_milestones"("landObjectId");

-- CreateIndex
CREATE INDEX "external_milestone_events_milestoneId_occurredAt_idx" ON "external_milestone_events"("milestoneId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "transmittals_number_key" ON "transmittals"("number");

-- CreateIndex
CREATE UNIQUE INDEX "transmittals_replacesId_key" ON "transmittals"("replacesId");

-- CreateIndex
CREATE UNIQUE INDEX "transmittals_verificationCode_key" ON "transmittals"("verificationCode");

-- CreateIndex
CREATE INDEX "transmittals_dossierId_status_idx" ON "transmittals"("dossierId", "status");

-- CreateIndex
CREATE INDEX "transmittals_status_dueAt_idx" ON "transmittals"("status", "dueAt");

-- CreateIndex
CREATE UNIQUE INDEX "transmittal_items_transmittalId_documentVersionId_key" ON "transmittal_items"("transmittalId", "documentVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "transmittal_reserves_transmittalId_number_key" ON "transmittal_reserves"("transmittalId", "number");

-- AddForeignKey
ALTER TABLE "external_milestones" ADD CONSTRAINT "external_milestones_dossierId_fkey" FOREIGN KEY ("dossierId") REFERENCES "dossiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_milestones" ADD CONSTRAINT "external_milestones_landObjectId_fkey" FOREIGN KEY ("landObjectId") REFERENCES "land_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_milestones" ADD CONSTRAINT "external_milestones_decisionVersionId_fkey" FOREIGN KEY ("decisionVersionId") REFERENCES "document_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_milestones" ADD CONSTRAINT "external_milestones_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_milestone_events" ADD CONSTRAINT "external_milestone_events_milestoneId_fkey" FOREIGN KEY ("milestoneId") REFERENCES "external_milestones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_milestone_events" ADD CONSTRAINT "external_milestone_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transmittals" ADD CONSTRAINT "transmittals_dossierId_fkey" FOREIGN KEY ("dossierId") REFERENCES "dossiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transmittals" ADD CONSTRAINT "transmittals_milestoneId_fkey" FOREIGN KEY ("milestoneId") REFERENCES "external_milestones"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transmittals" ADD CONSTRAINT "transmittals_recipientUserId_fkey" FOREIGN KEY ("recipientUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transmittals" ADD CONSTRAINT "transmittals_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transmittals" ADD CONSTRAINT "transmittals_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transmittals" ADD CONSTRAINT "transmittals_receiptVersionId_fkey" FOREIGN KEY ("receiptVersionId") REFERENCES "document_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transmittals" ADD CONSTRAINT "transmittals_replacesId_fkey" FOREIGN KEY ("replacesId") REFERENCES "transmittals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transmittal_items" ADD CONSTRAINT "transmittal_items_transmittalId_fkey" FOREIGN KEY ("transmittalId") REFERENCES "transmittals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transmittal_items" ADD CONSTRAINT "transmittal_items_documentVersionId_fkey" FOREIGN KEY ("documentVersionId") REFERENCES "document_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transmittal_reserves" ADD CONSTRAINT "transmittal_reserves_transmittalId_fkey" FOREIGN KEY ("transmittalId") REFERENCES "transmittals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transmittal_reserves" ADD CONSTRAINT "transmittal_reserves_liftedById_fkey" FOREIGN KEY ("liftedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
