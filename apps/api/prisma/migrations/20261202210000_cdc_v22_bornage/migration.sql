-- CreateEnum
CREATE TYPE "BoundaryStatus" AS ENUM ('PREPARATION', 'CONVOQUE', 'SEANCE_TENUE', 'PV_EN_SIGNATURE', 'PV_SIGNE', 'CARENCE', 'CONTESTE', 'CLOS', 'ANNULE');

-- CreateEnum
CREATE TYPE "ConvocationChannel" AS ENUM ('COURRIER', 'RECOMMANDE', 'MAIN_PROPRE', 'SMS', 'EMAIL');

-- CreateEnum
CREATE TYPE "Attendance" AS ENUM ('PRESENT', 'REPRESENTE', 'ABSENT');

-- CreateEnum
CREATE TYPE "BoundarySignature" AS ENUM ('EN_ATTENTE', 'SIGNE', 'REFUS', 'CONTESTE');

-- CreateTable
CREATE TABLE "boundary_surveys" (
    "id" UUID NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "dossierId" UUID NOT NULL,
    "landObjectId" UUID,
    "round" INTEGER NOT NULL DEFAULT 1,
    "previousId" UUID,
    "status" "BoundaryStatus" NOT NULL DEFAULT 'PREPARATION',
    "scheduledAt" TIMESTAMPTZ(3),
    "place" TEXT,
    "noticeDays" INTEGER NOT NULL,
    "surveyorId" UUID,
    "convokedAt" TIMESTAMPTZ(3),
    "heldAt" TIMESTAMPTZ(3),
    "sessionNotes" TEXT,
    "minutes" TEXT,
    "minutesAt" TIMESTAMPTZ(3),
    "surveyorSignedAt" TIMESTAMPTZ(3),
    "minutesSha256" VARCHAR(64),
    "outcomeAt" TIMESTAMPTZ(3),
    "outcomeNote" TEXT,
    "closedAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),
    "cancelReason" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "boundary_surveys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "boundary_invitees" (
    "id" UUID NOT NULL,
    "surveyId" UUID NOT NULL,
    "dossierPartyId" UUID NOT NULL,
    "convocationChannel" "ConvocationChannel",
    "convokedAt" TIMESTAMPTZ(3),
    "convocationProof" VARCHAR(200),
    "mailItemId" UUID,
    "attendance" "Attendance",
    "representativeName" VARCHAR(200),
    "identityChecked" BOOLEAN NOT NULL DEFAULT false,
    "signature" "BoundarySignature" NOT NULL DEFAULT 'EN_ATTENTE',
    "signMethod" VARCHAR(20),
    "signedAt" TIMESTAMPTZ(3),
    "signatureImage" TEXT,
    "signedMinutesSha256" VARCHAR(64),
    "refusalReason" TEXT,
    "otpHash" VARCHAR(128),
    "otpExpiresAt" TIMESTAMPTZ(3),
    "otpAttempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "boundary_invitees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "boundary_markers" (
    "id" UUID NOT NULL,
    "surveyId" UUID NOT NULL,
    "label" VARCHAR(40) NOT NULL,
    "kind" VARCHAR(20) NOT NULL DEFAULT 'POSEE',
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "notes" TEXT,

    CONSTRAINT "boundary_markers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "boundary_attachments" (
    "id" UUID NOT NULL,
    "surveyId" UUID NOT NULL,
    "documentVersionId" UUID NOT NULL,
    "kind" VARCHAR(30) NOT NULL,
    "addedById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "boundary_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "boundary_surveys_number_key" ON "boundary_surveys"("number");

-- CreateIndex
CREATE UNIQUE INDEX "boundary_surveys_previousId_key" ON "boundary_surveys"("previousId");

-- CreateIndex
CREATE INDEX "boundary_surveys_dossierId_idx" ON "boundary_surveys"("dossierId");

-- CreateIndex
CREATE UNIQUE INDEX "boundary_invitees_surveyId_dossierPartyId_key" ON "boundary_invitees"("surveyId", "dossierPartyId");

-- CreateIndex
CREATE UNIQUE INDEX "boundary_attachments_surveyId_documentVersionId_key" ON "boundary_attachments"("surveyId", "documentVersionId");

-- AddForeignKey
ALTER TABLE "boundary_surveys" ADD CONSTRAINT "boundary_surveys_dossierId_fkey" FOREIGN KEY ("dossierId") REFERENCES "dossiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boundary_surveys" ADD CONSTRAINT "boundary_surveys_landObjectId_fkey" FOREIGN KEY ("landObjectId") REFERENCES "land_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boundary_surveys" ADD CONSTRAINT "boundary_surveys_previousId_fkey" FOREIGN KEY ("previousId") REFERENCES "boundary_surveys"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boundary_surveys" ADD CONSTRAINT "boundary_surveys_surveyorId_fkey" FOREIGN KEY ("surveyorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boundary_surveys" ADD CONSTRAINT "boundary_surveys_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boundary_invitees" ADD CONSTRAINT "boundary_invitees_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "boundary_surveys"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boundary_invitees" ADD CONSTRAINT "boundary_invitees_dossierPartyId_fkey" FOREIGN KEY ("dossierPartyId") REFERENCES "dossier_parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boundary_invitees" ADD CONSTRAINT "boundary_invitees_mailItemId_fkey" FOREIGN KEY ("mailItemId") REFERENCES "mail_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boundary_markers" ADD CONSTRAINT "boundary_markers_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "boundary_surveys"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boundary_attachments" ADD CONSTRAINT "boundary_attachments_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "boundary_surveys"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boundary_attachments" ADD CONSTRAINT "boundary_attachments_documentVersionId_fkey" FOREIGN KEY ("documentVersionId") REFERENCES "document_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boundary_attachments" ADD CONSTRAINT "boundary_attachments_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

