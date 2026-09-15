-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "postgis";

-- CreateEnum
CREATE TYPE "HierarchyLevel" AS ENUM ('EMPLOYE', 'N1', 'N2', 'DIRECTION', 'DG', 'DGG', 'PDG');

-- CreateEnum
CREATE TYPE "OrgUnitType" AS ENUM ('SIEGE', 'DIRECTION', 'DEPARTEMENT', 'SERVICE', 'SUCCURSALE', 'EQUIPE');

-- CreateEnum
CREATE TYPE "ClientType" AS ENUM ('PERSONNE_PHYSIQUE', 'PERSONNE_MORALE', 'ADMINISTRATION');

-- CreateEnum
CREATE TYPE "DossierStatus" AS ENUM ('EN_QUALIFICATION', 'EN_COURS', 'TERMINE', 'ANNULE');

-- CreateEnum
CREATE TYPE "Priority" AS ENUM ('BASSE', 'NORMALE', 'HAUTE', 'CRITIQUE');

-- CreateEnum
CREATE TYPE "OriginCode" AS ENUM ('SIEGE', 'SUCCURSALE', 'CLIENT', 'RECOMMANDATION', 'PARTENAIRE', 'APPORTEUR', 'INTERNE');

-- CreateEnum
CREATE TYPE "StepStatus" AS ENUM ('A_VENIR', 'ACTIVE', 'TERMINEE', 'ANNULEE');

-- CreateEnum
CREATE TYPE "AssignmentRole" AS ENUM ('EXECUTANT', 'CONTROLEUR', 'VALIDEUR', 'OBSERVATEUR', 'SUPPLEANT');

-- CreateEnum
CREATE TYPE "AssignmentStatus" AS ENUM ('OUVERT', 'RECU', 'EN_COURS', 'EN_ATTENTE', 'BLOQUE', 'A_CONTROLER', 'A_CORRIGER', 'EN_VALIDATION', 'VALIDE', 'TERMINE', 'ANNULE');

-- CreateEnum
CREATE TYPE "DecisionType" AS ENUM ('CONTROLE', 'VALIDATION');

-- CreateEnum
CREATE TYPE "DecisionResult" AS ENUM ('CONFORME', 'NON_CONFORME', 'VALIDE', 'REJETE');

-- CreateTable
CREATE TABLE "branches" (
    "id" UUID NOT NULL,
    "code" VARCHAR(10) NOT NULL,
    "name" TEXT NOT NULL,
    "city" TEXT,
    "address" TEXT,
    "phone" TEXT,
    "isHeadOffice" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "branches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "org_units" (
    "id" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" TEXT NOT NULL,
    "type" "OrgUnitType" NOT NULL,
    "parentId" UUID,
    "branchId" UUID,
    "managerId" UUID,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "org_units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "jobTitle" TEXT,
    "phone" TEXT,
    "matricule" TEXT,
    "hierarchyLevel" "HierarchyLevel" NOT NULL DEFAULT 'EMPLOYE',
    "orgUnitId" UUID,
    "branchId" UUID,
    "managerId" UUID,
    "hourlyCost" DECIMAL(12,2),
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT true,
    "failedLogins" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMPTZ(3),
    "lastLoginAt" TIMESTAMPTZ(3),
    "deactivatedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "system" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permissions" (
    "code" VARCHAR(80) NOT NULL,
    "module" VARCHAR(10) NOT NULL,
    "description" TEXT NOT NULL,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "roleId" UUID NOT NULL,
    "permissionCode" VARCHAR(80) NOT NULL,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("roleId","permissionCode")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "userId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "grantedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("userId","roleId")
);

-- CreateTable
CREATE TABLE "delegations" (
    "id" UUID NOT NULL,
    "fromUserId" UUID NOT NULL,
    "toUserId" UUID NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delegations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "refreshTokenHash" TEXT NOT NULL,
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clients" (
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "type" "ClientType" NOT NULL,
    "name" TEXT NOT NULL,
    "firstName" TEXT,
    "idDocument" TEXT,
    "taxNumber" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "city" TEXT,
    "notes" TEXT,
    "deactivatedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "clients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partners" (
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" TEXT NOT NULL,
    "conventionRef" TEXT,
    "contactName" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "deactivatedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "partners_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referrers" (
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "remunerationRules" TEXT,
    "deactivatedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "referrers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_types" (
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "defaultSlaDays" INTEGER,
    "workflowTemplateId" UUID,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "service_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_checklist_items" (
    "id" UUID NOT NULL,
    "serviceTypeId" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "mandatory" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "service_checklist_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settings" (
    "key" VARCHAR(80) NOT NULL,
    "value" JSONB NOT NULL,
    "description" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "dossiers" (
    "id" UUID NOT NULL,
    "reference" VARCHAR(40) NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" "DossierStatus" NOT NULL DEFAULT 'EN_QUALIFICATION',
    "priority" "Priority" NOT NULL DEFAULT 'NORMALE',
    "urgent" BOOLEAN NOT NULL DEFAULT false,
    "clientId" UUID NOT NULL,
    "serviceTypeId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "orgUnitId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "createdById" UUID NOT NULL,
    "landReference" VARCHAR(80),
    "region" TEXT,
    "department" TEXT,
    "district" TEXT,
    "locality" TEXT,
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "areaSqm" DECIMAL(14,2),
    "estimatedCost" DECIMAL(14,2),
    "estimatedDelayDays" INTEGER,
    "quotedPrice" DECIMAL(14,2),
    "dueAt" TIMESTAMPTZ(3),
    "qualifiedAt" TIMESTAMPTZ(3),
    "qualifiedById" UUID,
    "closedAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),
    "cancelReason" TEXT,
    "reopenCount" INTEGER NOT NULL DEFAULT 0,
    "lastActivityAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "dossiers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dossier_origins" (
    "dossierId" UUID NOT NULL,
    "code" "OriginCode" NOT NULL,
    "channel" TEXT,
    "originBranchId" UUID,
    "originOrgUnitId" UUID,
    "initiatorUserId" UUID,
    "campaign" TEXT,
    "recommendedByName" TEXT,
    "relationship" TEXT,
    "partnerId" UUID,
    "partnerReference" TEXT,
    "referrerId" UUID,
    "referrerReference" TEXT,
    "notes" TEXT,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dossier_origins_pkey" PRIMARY KEY ("dossierId")
);

-- CreateTable
CREATE TABLE "dossier_sequences" (
    "branchId" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "lastValue" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "dossier_sequences_pkey" PRIMARY KEY ("branchId","year")
);

-- CreateTable
CREATE TABLE "dossier_checklist_items" (
    "id" UUID NOT NULL,
    "dossierId" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "mandatory" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "checked" BOOLEAN NOT NULL DEFAULT false,
    "checkedById" UUID,
    "checkedAt" TIMESTAMPTZ(3),
    "comment" TEXT,

    CONSTRAINT "dossier_checklist_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workflow_templates" (
    "id" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "workflow_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workflow_step_templates" (
    "id" UUID NOT NULL,
    "templateId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "slaHours" INTEGER,
    "requiresControl" BOOLEAN NOT NULL DEFAULT false,
    "requiresValidation" BOOLEAN NOT NULL DEFAULT false,
    "segregationOfDuties" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "workflow_step_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dossier_steps" (
    "id" UUID NOT NULL,
    "dossierId" UUID NOT NULL,
    "templateStepId" UUID,
    "position" INTEGER NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" TEXT NOT NULL,
    "status" "StepStatus" NOT NULL DEFAULT 'A_VENIR',
    "responsibleId" UUID,
    "slaHours" INTEGER,
    "requiresControl" BOOLEAN NOT NULL DEFAULT false,
    "requiresValidation" BOOLEAN NOT NULL DEFAULT false,
    "segregationOfDuties" BOOLEAN NOT NULL DEFAULT true,
    "dueAt" TIMESTAMPTZ(3),
    "activatedAt" TIMESTAMPTZ(3),
    "completedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dossier_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assignments" (
    "id" UUID NOT NULL,
    "dossierId" UUID NOT NULL,
    "stepId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "AssignmentRole" NOT NULL,
    "status" "AssignmentStatus" NOT NULL DEFAULT 'OUVERT',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "assignedById" UUID NOT NULL,
    "instructions" TEXT,
    "statusReason" TEXT,
    "correctionCycles" INTEGER NOT NULL DEFAULT 0,
    "replacesId" UUID,
    "endReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "receivedAt" TIMESTAMPTZ(3),
    "acknowledgedAt" TIMESTAMPTZ(3),
    "startedAt" TIMESTAMPTZ(3),
    "pausedAt" TIMESTAMPTZ(3),
    "resumedAt" TIMESTAMPTZ(3),
    "submittedAt" TIMESTAMPTZ(3),
    "controlledAt" TIMESTAMPTZ(3),
    "returnedAt" TIMESTAMPTZ(3),
    "correctedAt" TIMESTAMPTZ(3),
    "validatedAt" TIMESTAMPTZ(3),
    "completedAt" TIMESTAMPTZ(3),
    "endedAt" TIMESTAMPTZ(3),
    "dueAt" TIMESTAMPTZ(3),
    "lastActivityAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "status_history" (
    "id" UUID NOT NULL,
    "assignmentId" UUID NOT NULL,
    "fromStatus" "AssignmentStatus",
    "toStatus" "AssignmentStatus" NOT NULL,
    "actorId" UUID NOT NULL,
    "reason" TEXT,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "step_decisions" (
    "id" UUID NOT NULL,
    "dossierId" UUID NOT NULL,
    "stepId" UUID NOT NULL,
    "assignmentId" UUID NOT NULL,
    "type" "DecisionType" NOT NULL,
    "result" "DecisionResult" NOT NULL,
    "actorId" UUID NOT NULL,
    "comment" TEXT,
    "cycle" INTEGER NOT NULL,
    "decidedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "step_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "events" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "eventType" VARCHAR(80) NOT NULL,
    "entityType" VARCHAR(40) NOT NULL,
    "entityId" UUID NOT NULL,
    "dossierId" UUID,
    "actorId" UUID,
    "occurredAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "oldState" JSONB,
    "newState" JSONB,
    "reason" TEXT,
    "requestId" VARCHAR(64),
    "correlationId" VARCHAR(64),
    "sessionId" UUID,
    "ip" VARCHAR(64),
    "userAgent" TEXT,
    "prevHash" CHAR(64),
    "hash" CHAR(64) NOT NULL DEFAULT '',

    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "branches_code_key" ON "branches"("code");

-- CreateIndex
CREATE UNIQUE INDEX "org_units_code_key" ON "org_units"("code");

-- CreateIndex
CREATE INDEX "org_units_parentId_idx" ON "org_units"("parentId");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_matricule_key" ON "users"("matricule");

-- CreateIndex
CREATE INDEX "users_managerId_idx" ON "users"("managerId");

-- CreateIndex
CREATE INDEX "users_orgUnitId_idx" ON "users"("orgUnitId");

-- CreateIndex
CREATE UNIQUE INDEX "roles_code_key" ON "roles"("code");

-- CreateIndex
CREATE INDEX "delegations_toUserId_startsAt_endsAt_idx" ON "delegations"("toUserId", "startsAt", "endsAt");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_refreshTokenHash_key" ON "sessions"("refreshTokenHash");

-- CreateIndex
CREATE INDEX "sessions_userId_idx" ON "sessions"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "clients_code_key" ON "clients"("code");

-- CreateIndex
CREATE INDEX "clients_name_idx" ON "clients"("name");

-- CreateIndex
CREATE UNIQUE INDEX "partners_code_key" ON "partners"("code");

-- CreateIndex
CREATE UNIQUE INDEX "referrers_code_key" ON "referrers"("code");

-- CreateIndex
CREATE UNIQUE INDEX "service_types_code_key" ON "service_types"("code");

-- CreateIndex
CREATE UNIQUE INDEX "dossiers_reference_key" ON "dossiers"("reference");

-- CreateIndex
CREATE INDEX "dossiers_status_idx" ON "dossiers"("status");

-- CreateIndex
CREATE INDEX "dossiers_branchId_idx" ON "dossiers"("branchId");

-- CreateIndex
CREATE INDEX "dossiers_orgUnitId_idx" ON "dossiers"("orgUnitId");

-- CreateIndex
CREATE INDEX "dossiers_ownerId_idx" ON "dossiers"("ownerId");

-- CreateIndex
CREATE INDEX "dossiers_clientId_idx" ON "dossiers"("clientId");

-- CreateIndex
CREATE INDEX "dossiers_landReference_idx" ON "dossiers"("landReference");

-- CreateIndex
CREATE INDEX "dossier_origins_code_idx" ON "dossier_origins"("code");

-- CreateIndex
CREATE INDEX "dossier_checklist_items_dossierId_idx" ON "dossier_checklist_items"("dossierId");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_templates_code_key" ON "workflow_templates"("code");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_step_templates_templateId_position_key" ON "workflow_step_templates"("templateId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "dossier_steps_dossierId_position_key" ON "dossier_steps"("dossierId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "assignments_replacesId_key" ON "assignments"("replacesId");

-- CreateIndex
CREATE INDEX "assignments_userId_active_idx" ON "assignments"("userId", "active");

-- CreateIndex
CREATE INDEX "assignments_dossierId_idx" ON "assignments"("dossierId");

-- CreateIndex
CREATE INDEX "assignments_stepId_idx" ON "assignments"("stepId");

-- CreateIndex
CREATE INDEX "status_history_assignmentId_occurredAt_idx" ON "status_history"("assignmentId", "occurredAt");

-- CreateIndex
CREATE INDEX "step_decisions_stepId_idx" ON "step_decisions"("stepId");

-- CreateIndex
CREATE UNIQUE INDEX "events_seq_key" ON "events"("seq");

-- CreateIndex
CREATE INDEX "events_dossierId_occurredAt_idx" ON "events"("dossierId", "occurredAt");

-- CreateIndex
CREATE INDEX "events_entityType_entityId_idx" ON "events"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "events_actorId_occurredAt_idx" ON "events"("actorId", "occurredAt");

-- CreateIndex
CREATE INDEX "events_eventType_idx" ON "events"("eventType");

-- AddForeignKey
ALTER TABLE "org_units" ADD CONSTRAINT "org_units_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "org_units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_units" ADD CONSTRAINT "org_units_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_units" ADD CONSTRAINT "org_units_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_orgUnitId_fkey" FOREIGN KEY ("orgUnitId") REFERENCES "org_units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permissionCode_fkey" FOREIGN KEY ("permissionCode") REFERENCES "permissions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delegations" ADD CONSTRAINT "delegations_fromUserId_fkey" FOREIGN KEY ("fromUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delegations" ADD CONSTRAINT "delegations_toUserId_fkey" FOREIGN KEY ("toUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_types" ADD CONSTRAINT "service_types_workflowTemplateId_fkey" FOREIGN KEY ("workflowTemplateId") REFERENCES "workflow_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_checklist_items" ADD CONSTRAINT "service_checklist_items_serviceTypeId_fkey" FOREIGN KEY ("serviceTypeId") REFERENCES "service_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossiers" ADD CONSTRAINT "dossiers_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossiers" ADD CONSTRAINT "dossiers_serviceTypeId_fkey" FOREIGN KEY ("serviceTypeId") REFERENCES "service_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossiers" ADD CONSTRAINT "dossiers_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossiers" ADD CONSTRAINT "dossiers_orgUnitId_fkey" FOREIGN KEY ("orgUnitId") REFERENCES "org_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossiers" ADD CONSTRAINT "dossiers_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossiers" ADD CONSTRAINT "dossiers_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossiers" ADD CONSTRAINT "dossiers_qualifiedById_fkey" FOREIGN KEY ("qualifiedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_origins" ADD CONSTRAINT "dossier_origins_dossierId_fkey" FOREIGN KEY ("dossierId") REFERENCES "dossiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_origins" ADD CONSTRAINT "dossier_origins_originBranchId_fkey" FOREIGN KEY ("originBranchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_origins" ADD CONSTRAINT "dossier_origins_originOrgUnitId_fkey" FOREIGN KEY ("originOrgUnitId") REFERENCES "org_units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_origins" ADD CONSTRAINT "dossier_origins_initiatorUserId_fkey" FOREIGN KEY ("initiatorUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_origins" ADD CONSTRAINT "dossier_origins_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "partners"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_origins" ADD CONSTRAINT "dossier_origins_referrerId_fkey" FOREIGN KEY ("referrerId") REFERENCES "referrers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_sequences" ADD CONSTRAINT "dossier_sequences_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_checklist_items" ADD CONSTRAINT "dossier_checklist_items_dossierId_fkey" FOREIGN KEY ("dossierId") REFERENCES "dossiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_checklist_items" ADD CONSTRAINT "dossier_checklist_items_checkedById_fkey" FOREIGN KEY ("checkedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_step_templates" ADD CONSTRAINT "workflow_step_templates_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "workflow_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_steps" ADD CONSTRAINT "dossier_steps_dossierId_fkey" FOREIGN KEY ("dossierId") REFERENCES "dossiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_steps" ADD CONSTRAINT "dossier_steps_templateStepId_fkey" FOREIGN KEY ("templateStepId") REFERENCES "workflow_step_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_steps" ADD CONSTRAINT "dossier_steps_responsibleId_fkey" FOREIGN KEY ("responsibleId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_dossierId_fkey" FOREIGN KEY ("dossierId") REFERENCES "dossiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_stepId_fkey" FOREIGN KEY ("stepId") REFERENCES "dossier_steps"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_replacesId_fkey" FOREIGN KEY ("replacesId") REFERENCES "assignments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "status_history" ADD CONSTRAINT "status_history_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "step_decisions" ADD CONSTRAINT "step_decisions_dossierId_fkey" FOREIGN KEY ("dossierId") REFERENCES "dossiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "step_decisions" ADD CONSTRAINT "step_decisions_stepId_fkey" FOREIGN KEY ("stepId") REFERENCES "dossier_steps"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "step_decisions" ADD CONSTRAINT "step_decisions_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================================
-- SIGTAF — intégrité de l'Event Log (CDC §21 ; PN-01, PN-03, ENF-05)
--  * occurredAt forcé à l'horloge serveur BD ;
--  * chaînage SHA-256 (prevHash → hash) sérialisé par verrou consultatif ;
--  * UPDATE / DELETE / TRUNCATE interdits sur events et status_history.
-- ============================================================================

CREATE OR REPLACE FUNCTION sigtaf_events_hash(
  p_prev text, p_type text, p_entity_type text, p_entity_id uuid, p_dossier uuid,
  p_actor uuid, p_at timestamptz, p_old jsonb, p_new jsonb, p_reason text
) RETURNS char(64) LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(digest(
      coalesce(p_prev, '') || '|' || p_type || '|' || p_entity_type || '|' || p_entity_id::text
      || '|' || coalesce(p_dossier::text, '') || '|' || coalesce(p_actor::text, '')
      || '|' || to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
      || '|' || coalesce(p_old::text, '') || '|' || coalesce(p_new::text, '')
      || '|' || coalesce(p_reason, ''), 'sha256'), 'hex')
$$;

CREATE OR REPLACE FUNCTION sigtaf_events_before_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_prev char(64);
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('sigtaf.events.chain'));
  SELECT e.hash INTO v_prev FROM events e ORDER BY e.seq DESC LIMIT 1;
  NEW."occurredAt" := clock_timestamp();
  NEW."prevHash"   := v_prev;
  NEW.hash := sigtaf_events_hash(v_prev, NEW."eventType", NEW."entityType", NEW."entityId",
                                 NEW."dossierId", NEW."actorId", NEW."occurredAt",
                                 NEW."oldState", NEW."newState", NEW.reason);
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION sigtaf_immutable_row() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'SIGTAF : la table % est append-only (PN-03) — % interdit', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'integrity_constraint_violation';
END $$;

CREATE TRIGGER events_chain BEFORE INSERT ON events
  FOR EACH ROW EXECUTE FUNCTION sigtaf_events_before_insert();
CREATE TRIGGER events_immutable BEFORE UPDATE OR DELETE ON events
  FOR EACH ROW EXECUTE FUNCTION sigtaf_immutable_row();
CREATE TRIGGER events_no_truncate BEFORE TRUNCATE ON events
  FOR EACH STATEMENT EXECUTE FUNCTION sigtaf_immutable_row();
CREATE TRIGGER status_history_immutable BEFORE UPDATE OR DELETE ON status_history
  FOR EACH ROW EXECUTE FUNCTION sigtaf_immutable_row();

-- Vérification de la chaîne : SELECT * FROM sigtaf_events_verify();
CREATE OR REPLACE FUNCTION sigtaf_events_verify()
RETURNS TABLE(ok boolean, checked bigint, broken_seq bigint) LANGUAGE plpgsql AS $$
DECLARE
  r record;
  v_prev char(64) := NULL;
  v_n bigint := 0;
BEGIN
  FOR r IN SELECT * FROM events ORDER BY seq LOOP
    IF r."prevHash" IS DISTINCT FROM v_prev
       OR r.hash <> sigtaf_events_hash(v_prev, r."eventType", r."entityType", r."entityId",
                                       r."dossierId", r."actorId", r."occurredAt",
                                       r."oldState", r."newState", r.reason) THEN
      ok := false; checked := v_n; broken_seq := r.seq; RETURN NEXT; RETURN;
    END IF;
    v_prev := r.hash; v_n := v_n + 1;
  END LOOP;
  ok := true; checked := v_n; broken_seq := NULL; RETURN NEXT;
END $$;
