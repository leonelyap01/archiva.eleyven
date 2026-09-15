# Architecture SIGTAF (lots L0–L2)

## Vue d'ensemble

```
Navigateur ──(cookies httpOnly, même origine)──► Next.js (apps/web)
                                                  ├─ pages App Router (client components + TanStack Query)
                                                  ├─ middleware : refresh de session, redirection /login
                                                  └─ /api/* : proxy vers l'API (relais cookies + x-request-id)
                                                          │
                                                          ▼
                                               NestJS (apps/api) :4100
                                                  ├─ ThrottlerGuard → JwtAuthGuard → PermissionsGuard
                                                  ├─ RequestContext (AsyncLocalStorage) : request_id, session, acteur, IP
                                                  ├─ modules métier (transactions Prisma)
                                                  └─ EventLogService.append(tx, …) dans chaque transaction
                                                          │
                                                          ▼
                                            PostgreSQL 16 + PostGIS (+ pgcrypto)
                                                  └─ triggers : horodatage serveur, chaînage SHA-256,
                                                     interdiction UPDATE/DELETE sur events et status_history
```

## Principes non négociables → mécanismes

| Principe (CDC §4) | Mécanisme |
|---|---|
| PN-01 Traçabilité | Chaque service métier écrit ses événements **dans la même transaction** que la mutation (`EventLogService.append(tx, …)`). Les horodatages critiques (§9.1) sont des colonnes dédiées d'`assignments`, posées côté serveur. |
| PN-02 Responsabilité | `dossier_steps.responsibleId` obligatoire à l'activation (RM-003) ; `assignments` typées par rôle (exécutant, contrôleur, valideur, observateur, suppléant) ; `dossiers.ownerId`. |
| PN-03 Intégrité | `events` et `status_history` sont append-only (triggers) ; les modifications de dossier passent par un verrou optimiste (`version`) et un diff avant/après. |
| PN-04 Séparation des fonctions | `workflow_step_templates.segregationOfDuties` ; refus d'affecter le même utilisateur en exécutant et contrôleur/valideur ; refus de contrôler/valider son propre travail. |
| PN-05 Pilotage | `ScopeService` calcule le périmètre (subordonnés récursifs, unités managées, succursales, délégations) ; `/supervision/overview` classe chaque affectation active par indicateur (§10). |
| PN-06 Preuve | Décisions (`step_decisions`) liées à un acteur, un cycle et un commentaire obligatoire en cas de non-conformité ; empreintes SHA-256 chaînées ; `sigtaf_events_verify()`. |
| PN-07 Configurabilité | Table `settings` (seuils, SLA par défaut), modèles de workflow et checklists par prestation éditables sans code. |
| PN-08 Sécurité | RBAC par permissions (`@RequirePermission`), périmètre organisationnel appliqué à chaque lecture de dossier (404 sans fuite), MFA prévue (L?/M14), verrouillage après échecs, refresh tokens hachés et rotatifs, cookies httpOnly. |

## Event Log (CDC §21)

- Colonnes : `eventType`, `entityType/entityId`, `dossierId`, `actorId`, `occurredAt` (horloge BD), `oldState/newState` (JSONB), `reason`, `requestId/correlationId`, `sessionId`, `ip/userAgent`, `prevHash/hash`.
- Trigger `events_chain` : verrou consultatif transactionnel, `occurredAt := clock_timestamp()`, `hash := sha256(prev ‖ champs)`.
- `SELECT * FROM sigtaf_events_verify()` (exposé sur `GET /audit/verify`) recalcule toute la chaîne.
- Protection infrastructure recommandée en production : rôle applicatif sans `DELETE`/`UPDATE`/`TRUNCATE` sur `events`, sauvegardes WAL, export périodique des empreintes.

## Machine à états des affectations (CDC §9)

`assignment-transitions.ts` est pur et testé : `applyTransition` (RECEIVE, START, WAIT, BLOCK, SUBMIT, CANCEL)
et `applyDecision` (CONTROLE, VALIDATION). Le service applique le résultat, écrit `status_history`, l'événement
`ASSIGNMENT.STATUS_CHANGED`, puis `onAssignmentTerminated` clôt l'étape, en active la suivante ou termine le dossier.

## Périmètre de visibilité (CDC §6)

`Scope = { global, userIds, orgUnitIds, branchIds }` → clause Prisma `dossierWhere` combinant propriétaire,
créateur, affectations actives, responsabilité d'étape, unité organisationnelle et succursale.
DG/DGG/PDG et la permission `dossier.read_all` donnent la vision consolidée.

## Prochains lots

- **L3** : notifications (interne, e-mail), relances et escalades planifiées (job asynchrone), matrice §17.
- **L4** : GED (stockage objet, versions, hash de fichier), contrôles structurés par checklist, non-conformités, contre-contrôle, prérequis de clôture RM-012.
- **L5** : coûts, budget, temps imputé, facturation, encaissement, marge.
- **L6** : géométries PostGIS (`geometry(MultiPolygon, 4326)`), carte, import/export.
- **L7/L8** : reporting consolidé, couche IA assistive.
