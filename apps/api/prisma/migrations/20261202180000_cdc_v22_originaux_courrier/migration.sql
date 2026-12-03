-- CreateEnum
CREATE TYPE "PhysicalFileStatus" AS ENUM ('EN_PLACE', 'PRETE', 'EGAREE');

-- CreateEnum
CREATE TYPE "MailDirection" AS ENUM ('ARRIVEE', 'DEPART');

-- CreateEnum
CREATE TYPE "MailChannel" AS ENUM ('POSTE', 'RECOMMANDE', 'MAIN_PROPRE', 'COURSIER', 'EMAIL', 'DEPOT_GUICHET', 'AUTRE');

-- CreateEnum
CREATE TYPE "MailStatus" AS ENUM ('A_TRAITER', 'EN_COURS', 'REPONDU', 'ENVOYE', 'CLASSE');

-- CreateEnum
CREATE TYPE "MailAttachmentKind" AS ENUM ('SCAN', 'PREUVE', 'AUTRE');

-- CreateTable
CREATE TABLE "physical_files" (
    "id" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "dossierId" UUID NOT NULL,
    "label" VARCHAR(200) NOT NULL,
    "room" VARCHAR(120),
    "cabinet" VARCHAR(120),
    "shelf" VARCHAR(120),
    "box" VARCHAR(120),
    "status" "PhysicalFileStatus" NOT NULL DEFAULT 'EN_PLACE',
    "notes" TEXT,
    "lostAt" TIMESTAMPTZ(3),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "physical_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "physical_loans" (
    "id" UUID NOT NULL,
    "fileId" UUID NOT NULL,
    "borrowerId" UUID,
    "borrowerName" VARCHAR(200),
    "purpose" TEXT,
    "lentAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueAt" TIMESTAMPTZ(3) NOT NULL,
    "lentById" UUID NOT NULL,
    "returnedAt" TIMESTAMPTZ(3),
    "returnedById" UUID,
    "reminderCount" INTEGER NOT NULL DEFAULT 0,
    "lastReminderAt" TIMESTAMPTZ(3),
    "escalatedAt" TIMESTAMPTZ(3),

    CONSTRAINT "physical_loans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mail_items" (
    "id" UUID NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "direction" "MailDirection" NOT NULL,
    "date" TIMESTAMPTZ(3) NOT NULL,
    "correspondent" VARCHAR(200) NOT NULL,
    "correspondentOrg" VARCHAR(200),
    "subject" TEXT NOT NULL,
    "channel" "MailChannel" NOT NULL DEFAULT 'POSTE',
    "externalRef" VARCHAR(120),
    "dossierId" UUID,
    "assigneeId" UUID,
    "responseRequired" BOOLEAN NOT NULL DEFAULT false,
    "responseDueAt" TIMESTAMPTZ(3),
    "status" "MailStatus" NOT NULL DEFAULT 'A_TRAITER',
    "replyToId" UUID,
    "transmittalId" UUID,
    "proofRef" VARCHAR(120),
    "proofAt" TIMESTAMPTZ(3),
    "notes" TEXT,
    "confidential" BOOLEAN NOT NULL DEFAULT false,
    "reminderCount" INTEGER NOT NULL DEFAULT 0,
    "lastReminderAt" TIMESTAMPTZ(3),
    "closedAt" TIMESTAMPTZ(3),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "mail_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mail_attachments" (
    "id" UUID NOT NULL,
    "mailId" UUID NOT NULL,
    "kind" "MailAttachmentKind" NOT NULL DEFAULT 'SCAN',
    "fileName" TEXT NOT NULL,
    "mimeType" VARCHAR(120) NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "storageKey" TEXT NOT NULL,
    "uploadedById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mail_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "physical_files_code_key" ON "physical_files"("code");

-- CreateIndex
CREATE INDEX "physical_files_dossierId_idx" ON "physical_files"("dossierId");

-- CreateIndex
CREATE INDEX "physical_loans_fileId_returnedAt_idx" ON "physical_loans"("fileId", "returnedAt");

-- CreateIndex
CREATE INDEX "physical_loans_returnedAt_dueAt_idx" ON "physical_loans"("returnedAt", "dueAt");

-- CreateIndex
CREATE UNIQUE INDEX "mail_items_number_key" ON "mail_items"("number");

-- CreateIndex
CREATE INDEX "mail_items_direction_date_idx" ON "mail_items"("direction", "date");

-- CreateIndex
CREATE INDEX "mail_items_dossierId_idx" ON "mail_items"("dossierId");

-- CreateIndex
CREATE INDEX "mail_items_status_responseDueAt_idx" ON "mail_items"("status", "responseDueAt");

-- CreateIndex
CREATE INDEX "mail_attachments_mailId_idx" ON "mail_attachments"("mailId");

-- AddForeignKey
ALTER TABLE "physical_files" ADD CONSTRAINT "physical_files_dossierId_fkey" FOREIGN KEY ("dossierId") REFERENCES "dossiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "physical_files" ADD CONSTRAINT "physical_files_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "physical_loans" ADD CONSTRAINT "physical_loans_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "physical_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "physical_loans" ADD CONSTRAINT "physical_loans_borrowerId_fkey" FOREIGN KEY ("borrowerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "physical_loans" ADD CONSTRAINT "physical_loans_lentById_fkey" FOREIGN KEY ("lentById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "physical_loans" ADD CONSTRAINT "physical_loans_returnedById_fkey" FOREIGN KEY ("returnedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mail_items" ADD CONSTRAINT "mail_items_dossierId_fkey" FOREIGN KEY ("dossierId") REFERENCES "dossiers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mail_items" ADD CONSTRAINT "mail_items_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mail_items" ADD CONSTRAINT "mail_items_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mail_items" ADD CONSTRAINT "mail_items_replyToId_fkey" FOREIGN KEY ("replyToId") REFERENCES "mail_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mail_items" ADD CONSTRAINT "mail_items_transmittalId_fkey" FOREIGN KEY ("transmittalId") REFERENCES "transmittals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mail_attachments" ADD CONSTRAINT "mail_attachments_mailId_fkey" FOREIGN KEY ("mailId") REFERENCES "mail_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mail_attachments" ADD CONSTRAINT "mail_attachments_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

