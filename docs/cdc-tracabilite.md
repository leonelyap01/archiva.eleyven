# Matrice de traçabilité CDC ↔ implémentation (lots L0–L2)

## Règles métier prioritaires (§27)

| Règle | Implémentation | Vérification |
|---|---|---|
| RM-001 origine obligatoire | `dossier_origins` 1-1 avec `dossiers`, schéma Zod discriminé par code (`dossiers.schemas.ts`) | e2e CA-01 (400 sans origine / origine incomplète) |
| RM-002 timestamp serveur à la création | `createdAt` posé par l'API, `DOSSIER.CREATED` horodaté par la BD | e2e CA-01 |
| RM-003 responsable d'étape active | `WorkflowService.activateStep` exige `responsibleId` | e2e CA-02 |
| RM-004 réception horodatée | transition `RECEIVE` → `receivedAt`, `acknowledgedAt`, `status_history`, événement | e2e US-001 |
| RM-005 historique de réaffectation | ancienne affectation `active=false`, `endedAt`, `endReason`, nouvelle avec `replacesId` | e2e RM-005 |
| RM-006 contrôle avant validation | `requiresControl` → statut `A_CONTROLER` obligatoire avant `EN_VALIDATION` | unit + e2e CA-05 |
| RM-007 observation critique bloquante | commentaire obligatoire en non-conformité ; retour `A_CORRIGER` (modèle d'observation détaillé : L4) | unit |
| RM-008 pas de suppression de version | pas de suppression physique ; versions GED : L4 | — |
| RM-009 alerte SLA | indicateurs `overdue`/`atRisk` (Control Tower) ; notifications : L3 | e2e CA-04 |
| RM-010 périmètre du supérieur | `ScopeService` + `/supervision/*` | e2e CA-04 |
| RM-011 audit budgétaire | L5 | — |
| RM-012 prérequis de clôture | toutes étapes terminées → `DOSSIER.CLOSED` ; qualité/GED/facturation : L4–L5 | e2e (clôture d'étape) |
| RM-013 suppressions logiques | `deactivatedAt`, `cancelledAt`, aucune route DELETE | — |
| RM-014 validation = utilisateur habilité + timestamp | `step_decisions` (acteur, `decidedAt`), permission `workflow.validate`, PN-04 | e2e US-007 |

## Critères d'acceptation (§29)

| Critère | Statut | Preuve |
|---|---|---|
| CA-01 identifiant unique, origine, timestamp | ✔ | `SIG-{SUCC}-{AAAA}-{NNNNN}` par séquence atomique ; e2e |
| CA-02 employé, rôle, étape, réception, échéance visibles | ✔ | fiche Dossier 360° onglet Workflow ; e2e |
| CA-03 trace avant/après des statuts | ✔ | `status_history` + `oldState/newState` ; e2e |
| CA-04 N+1 voit retards et inactivité | ✔ | `/supervision/overview` ; e2e |
| CA-05 contrôle → observations → retour d'étape | ✔ (commentaire) / L4 (observations structurées) | e2e |
| CA-06 nouvelle version sans suppression | L4 | — |
| CA-07 budget/engagé/réel/écart | L5 | — |
| CA-08 marge | L5 | — |
| CA-09 escalade tracée | partiel : indicateurs + « attirer l'attention » auditée ; escalade automatique L3 | e2e |
| CA-10 chronologie complète reconstituable | ✔ | `/dossiers/:id/timeline`, `/audit/events`, `/audit/verify` ; e2e |

## Horodatages obligatoires (§9.1) → colonnes `assignments`

`createdAt`, `receivedAt`, `acknowledgedAt`, `startedAt`, `pausedAt`, `resumedAt`, `submittedAt`, `controlledAt`,
`returnedAt`, `correctedAt`, `validatedAt`, `completedAt`, `dueAt`, `lastActivityAt` — tous `timestamptz`, posés par le serveur.

## Écrans (§26)

| Écran | Route web |
|---|---|
| E01 Dashboard personnel | `/` |
| E02 Control Tower | `/supervision` |
| E03 Registre | `/dossiers` |
| E04 Dossier 360° | `/dossiers/[id]` (Synthèse) |
| E05 Timeline | `/dossiers/[id]?tab=timeline` |
| E06 Responsabilités · E07 Workflow | `/dossiers/[id]?tab=workflow` |
| E15 Administration | `/admin` |
| E16 Audit | `/audit` |
| E08–E14 | lots L4–L7 |
