-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- CreateEnum
CREATE TYPE "TenantStatus" AS ENUM ('PENDING', 'ACTIVE', 'SUSPENDED', 'REJECTED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "Plan" AS ENUM ('ESSAI', 'ESSENTIEL', 'PROFESSIONNEL', 'ENTREPRISE');

-- CreateTable
CREATE TABLE "tenants" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(40) NOT NULL,
    "name" TEXT NOT NULL,
    "legalName" TEXT,
    "orderNumber" VARCHAR(60),
    "taxNumber" VARCHAR(60),
    "country" CHAR(2) NOT NULL DEFAULT 'CM',
    "city" TEXT,
    "address" TEXT,
    "phone" TEXT,
    "contactEmail" TEXT NOT NULL,
    "status" "TenantStatus" NOT NULL DEFAULT 'PENDING',
    "plan" "Plan" NOT NULL DEFAULT 'ESSAI',
    "maxUsers" INTEGER,
    "storageQuotaMb" INTEGER,
    "trialEndsAt" TIMESTAMPTZ(3),
    "paidUntil" TIMESTAMPTZ(3),
    "dbName" VARCHAR(63),
    "provisionedAt" TIMESTAMPTZ(3),
    "provisioningError" TEXT,
    "signup" JSONB,
    "approvedAt" TIMESTAMPTZ(3),
    "approvedById" UUID,
    "rejectedReason" TEXT,
    "suspendedAt" TIMESTAMPTZ(3),
    "suspendReason" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tenants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "failedLogins" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMPTZ(3),
    "lastLoginAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "platform_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_events" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "eventType" VARCHAR(80) NOT NULL,
    "entityType" VARCHAR(40) NOT NULL,
    "entityId" UUID NOT NULL,
    "tenantId" UUID,
    "actorId" UUID,
    "occurredAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "oldState" JSONB,
    "newState" JSONB,
    "reason" TEXT,
    "requestId" VARCHAR(64),
    "ip" VARCHAR(64),
    "prevHash" CHAR(64),
    "hash" CHAR(64) NOT NULL DEFAULT '',

    CONSTRAINT "platform_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tenants_slug_key" ON "tenants"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "tenants_dbName_key" ON "tenants"("dbName");

-- CreateIndex
CREATE INDEX "tenants_status_idx" ON "tenants"("status");

-- CreateIndex
CREATE UNIQUE INDEX "platform_users_email_key" ON "platform_users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "platform_events_seq_key" ON "platform_events"("seq");

-- CreateIndex
CREATE INDEX "platform_events_tenantId_occurredAt_idx" ON "platform_events"("tenantId", "occurredAt");

-- CreateIndex
CREATE INDEX "platform_events_eventType_idx" ON "platform_events"("eventType");

-- AddForeignKey
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "platform_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ============================================================================
-- SIGTAF plateforme — intégrité du journal d'audit (append-only, chaîné SHA-256)
-- ============================================================================
CREATE OR REPLACE FUNCTION platform_events_before_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_prev char(64);
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('sigtaf.platform_events.chain'));
  SELECT e.hash INTO v_prev FROM platform_events e ORDER BY e.seq DESC LIMIT 1;
  NEW."occurredAt" := clock_timestamp();
  NEW."prevHash" := v_prev;
  NEW.hash := encode(digest(
      coalesce(v_prev, '') || '|' || NEW."eventType" || '|' || NEW."entityType" || '|' || NEW."entityId"::text
      || '|' || coalesce(NEW."tenantId"::text, '') || '|' || coalesce(NEW."actorId"::text, '')
      || '|' || to_char(NEW."occurredAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
      || '|' || coalesce(NEW."oldState"::text, '') || '|' || coalesce(NEW."newState"::text, '')
      || '|' || coalesce(NEW.reason, ''), 'sha256'), 'hex');
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION platform_immutable_row() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'SIGTAF : la table % est append-only — % interdit', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'integrity_constraint_violation';
END $$;

CREATE TRIGGER platform_events_chain BEFORE INSERT ON platform_events
  FOR EACH ROW EXECUTE FUNCTION platform_events_before_insert();
CREATE TRIGGER platform_events_immutable BEFORE UPDATE OR DELETE ON platform_events
  FOR EACH ROW EXECUTE FUNCTION platform_immutable_row();
CREATE TRIGGER platform_events_no_truncate BEFORE TRUNCATE ON platform_events
  FOR EACH STATEMENT EXECUTE FUNCTION platform_immutable_row();
