-- CDC ARCHIVA v2.2 : états du dossier E01 à E25 (§6.2, §32), historique d'état (EF-WF-02),
-- numérotation ARC-{CABINET}-{TYPE}-{AAAA}-{N} (§7.3, ADM-CB-08).

-- CreateEnum
CREATE TYPE "DossierState" AS ENUM ('CREE', 'RECU', 'INCOMPLET', 'EN_AFFECTATION', 'AFFECTE', 'EN_TRAITEMENT', 'EN_ATTENTE', 'CONTROLE_QUALITE', 'CORRECTION_DEMANDEE', 'CORRIGE', 'VALIDE', 'ATTENTE_SIGNATURE', 'SIGNE', 'PRET_A_LIVRER', 'LIVRE', 'ARCHIVE', 'SUSPENDU', 'REJETE', 'ANNULE', 'REOUVERT', 'ATTENTE_TIERS', 'LITIGE', 'ACCOMPAGNEMENT', 'EN_GARANTIE', 'CLOS');

-- AlterTable
ALTER TABLE "service_types" ADD COLUMN     "refCode" VARCHAR(6);

-- AlterTable
ALTER TABLE "dossiers" ADD COLUMN     "archivedAt" TIMESTAMPTZ(3),
ADD COLUMN     "finalizedAt" TIMESTAMPTZ(3),
ADD COLUMN     "reopenedFromId" UUID,
ADD COLUMN     "resumeState" "DossierState",
ADD COLUMN     "state" "DossierState" NOT NULL DEFAULT 'CREE',
ADD COLUMN     "stateChangedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "stateReason" TEXT,
ADD COLUMN     "stateReasonCode" VARCHAR(80);

-- CreateTable
CREATE TABLE "dossier_state_history" (
    "id" UUID NOT NULL,
    "dossierId" UUID NOT NULL,
    "fromState" "DossierState",
    "toState" "DossierState" NOT NULL,
    "actorId" UUID,
    "reasonCode" VARCHAR(80),
    "reason" TEXT,
    "automatic" BOOLEAN NOT NULL DEFAULT false,
    "outOfTable" BOOLEAN NOT NULL DEFAULT false,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dossier_state_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reference_sequences" (
    "key" VARCHAR(60) NOT NULL,
    "lastValue" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "reference_sequences_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "dossier_state_history_dossierId_occurredAt_idx" ON "dossier_state_history"("dossierId", "occurredAt");

-- CreateIndex
CREATE INDEX "dossier_state_history_toState_occurredAt_idx" ON "dossier_state_history"("toState", "occurredAt");

-- CreateIndex
CREATE INDEX "dossiers_state_idx" ON "dossiers"("state");

-- AddForeignKey
ALTER TABLE "dossiers" ADD CONSTRAINT "dossiers_reopenedFromId_fkey" FOREIGN KEY ("reopenedFromId") REFERENCES "dossiers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_state_history" ADD CONSTRAINT "dossier_state_history_dossierId_fkey" FOREIGN KEY ("dossierId") REFERENCES "dossiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dossier_state_history" ADD CONSTRAINT "dossier_state_history_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Historique d'état inaltérable, comme le journal des événements et l'historique des affectations.
CREATE TRIGGER dossier_state_history_immutable BEFORE UPDATE OR DELETE ON dossier_state_history
FOR EACH ROW EXECUTE FUNCTION sigtaf_immutable_row();

-- Codes courts des types de dossiers dans la numérotation.
UPDATE service_types SET "refCode" = CASE code
  WHEN 'MORCELLEMENT' THEN 'MOR'
  WHEN 'FUSION' THEN 'FUS'
  WHEN 'IMMATRICULATION' THEN 'IMM'
  WHEN 'COPROPRIETE' THEN 'COP'
  WHEN 'CERT_LOCALISATION' THEN 'CDL'
  WHEN 'BORNAGE' THEN 'BOR'
  WHEN 'LOTISSEMENT' THEN 'LOT'
  WHEN 'LEVE_TOPO' THEN 'LTP'
  WHEN 'ACD' THEN 'ACD'
  WHEN 'CERTIFICAT_FONCIER' THEN 'CFO'
  ELSE UPPER(LEFT(REGEXP_REPLACE(code, '[^A-Za-z0-9]', '', 'g'), 3))
END
WHERE "refCode" IS NULL;

-- Reprise des dossiers existants (même texte que prisma/state-backfill.ts).
UPDATE dossiers d SET
     state = (CASE
       WHEN d.status = 'ANNULE' THEN 'ANNULE'
       WHEN d.status = 'TERMINE' THEN 'LIVRE'
       WHEN d.status = 'EN_QUALIFICATION' THEN 'CREE'
       WHEN EXISTS (SELECT 1 FROM dossier_steps s WHERE s."dossierId" = d.id AND s.status = 'ACTIVE' AND s.code = 'LIVRAISON') THEN 'PRET_A_LIVRER'
       WHEN EXISTS (SELECT 1 FROM assignments a WHERE a."dossierId" = d.id AND a.active AND a.role = 'EXECUTANT' AND a.status = 'A_CORRIGER') THEN 'CORRECTION_DEMANDEE'
       WHEN EXISTS (SELECT 1 FROM assignments a WHERE a."dossierId" = d.id AND a.active AND a.role = 'EXECUTANT' AND a.status = 'EN_VALIDATION')
         OR EXISTS (SELECT 1 FROM dossier_steps s WHERE s."dossierId" = d.id AND s.status = 'ACTIVE' AND s."requiresValidation" AND NOT s."requiresControl") THEN 'ATTENTE_SIGNATURE'
       WHEN EXISTS (SELECT 1 FROM assignments a WHERE a."dossierId" = d.id AND a.active AND a.role = 'EXECUTANT' AND a.status = 'A_CONTROLER') THEN 'CONTROLE_QUALITE'
       WHEN EXISTS (SELECT 1 FROM assignments a WHERE a."dossierId" = d.id AND a.active AND a.role = 'EXECUTANT' AND a.status = 'EN_COURS') THEN 'EN_TRAITEMENT'
       WHEN EXISTS (SELECT 1 FROM assignments a WHERE a."dossierId" = d.id AND a.active AND a.role = 'EXECUTANT' AND a.status IN ('EN_ATTENTE', 'BLOQUE')) THEN 'EN_ATTENTE'
       WHEN EXISTS (SELECT 1 FROM assignments a WHERE a."dossierId" = d.id AND a."startedAt" IS NOT NULL)
         OR EXISTS (SELECT 1 FROM dossier_steps s WHERE s."dossierId" = d.id AND s.status = 'TERMINEE') THEN 'EN_TRAITEMENT'
       ELSE 'AFFECTE'
     END)::"DossierState",
     "stateChangedAt" = COALESCE(d."cancelledAt", d."closedAt", d."lastActivityAt")
   WHERE NOT EXISTS (SELECT 1 FROM dossier_state_history h WHERE h."dossierId" = d.id);

INSERT INTO dossier_state_history (id, "dossierId", "fromState", "toState", "actorId", reason, automatic, "occurredAt")
   SELECT gen_random_uuid(), d.id, NULL, d.state, NULL, 'Reprise : état initial calculé lors de la mise en place des états du CDC v2.2', true, d."stateChangedAt"
   FROM dossiers d
   WHERE NOT EXISTS (SELECT 1 FROM dossier_state_history h WHERE h."dossierId" = d.id);
