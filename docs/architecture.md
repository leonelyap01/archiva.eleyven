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

## Notifications, relances et escalades (L3, CDC §17)

- **Notifications immédiates** : émises dans la transaction de l'action métier (`NotificationsService.notify(tx, …)`) —
  nouveau dossier → propriétaire ; affectation → exécutant + N+1 ; blocage → responsable d'étape + N+1 ;
  soumission → contrôleurs / valideurs désignés (à défaut le responsable d'étape) ; non-conformité / rejet →
  correcteur + responsable ; validation, clôture d'étape, réaffectation, « attirer l'attention ». L'acteur n'est
  jamais notifié de sa propre action.
- **Canaux** : interne (table `notifications`, cloche + page) toujours ; e-mail selon les préférences par catégorie
  (`notification_preferences`). Les e-mails sont persistés dans `email_outbox` puis envoyés par un job chaque minute
  (nodemailer, 5 tentatives) — aucune dépendance SMTP dans la transaction métier.
- **Surveillance planifiée** (`MonitoringService`, cron `MONITORING_CRON`) : `detectTriggers` (pur, testé) classe
  chaque affectation active selon les seuils de `settings` ; une **escalade** est créée par (affectation, déclencheur),
  notifiée au niveau 1, remontée au niveau suivant après `escalation.level_delay_hours`, relancée au dernier niveau
  toutes les `escalation.reminder_hours`, résolue automatiquement quand la condition disparaît, et suspendue par un
  accusé de prise en charge tracé. Chaque étape produit un événement `ESCALATION.*` (CA-09).
- **Matrice** (`escalation-rules.ts`) : SLA dépassé → affectataire + N+1, puis N+2, puis N+3 ; blocage → responsable
  d'étape + N+1, puis N+2 ; contrôle en retard → contrôleurs + responsable, puis leurs N+1 ; etc. En haut de hiérarchie,
  on remonte au dernier supérieur disponible.

## GED (L4, M08, CDC §13)

- Un `Document` par pièce (classe documentaire paramétrable, titre, étape, confidentialité) et des `DocumentVersion`
  **immuables** : chaque dépôt crée une version numérotée avec `sha256`, taille, type MIME, déposant et commentaire ;
  le fichier est écrit avec le flag `wx` (jamais réécrit) dans `STORAGE_DIR` (volume Docker `sigtaf-storage`).
- La version d'une correction porte `correctionOfObservationId` : toute correction est rattachée à son observation (CDC §12).
- Validation / signature interne d'une version (`validatedAt/By`, liée à l'empreinte) ; un document contenant une
  version validée ne peut plus être supprimé. Suppression **logique** uniquement (RM-013).
- Téléchargements journalisés (`DOCUMENT.DOWNLOADED`) ; documents confidentiels réservés à la permission
  `document.confidential` (ou au déposant). Accès sous périmètre de visibilité comme le dossier.

## Contrôle qualité structuré (L4, M07, CDC §12)

- `ControlChecklist` par étape et/ou prestation (critères obligatoires, gravité MINEURE/MAJEURE/CRITIQUE, rapport requis).
- `Control` = session de contrôle sur l'affectation soumise (`A_CONTROLER`) ; les cycles suivants sont des contre-contrôles.
  Le contrôleur renseigne les critères, émet des `Observation`s (code `NC-…`, gravité, localisation, **preuve obligatoire
  si CRITIQUE**, responsable et échéance de correction) puis clôt : le résultat est **dérivé** (`deriveControlResult`,
  pur et testé) et la décision passe par `WorkflowService.decideInTx` (mêmes transitions, notifications, événements).
- Cycle de vie d'une observation : OUVERTE → EN_CORRECTION (dépôt d'une version rattachée) → CORRIGEE (action déclarée)
  → VERIFIEE (contre-contrôle conforme, PN-04 : pas par le correcteur) ou retour OUVERTE (refus motivé, `reopenCount`) ;
  CLOTUREE par un valideur / la hiérarchie avec motif (acceptation en l'état tracée).
- RM-007 : re-soumission interdite tant qu'une observation de gravité ≥ `quality.blocking_severity` est ouverte.
- RM-012 : la dernière étape ne peut clore le dossier que si les classes documentaires exigées par la prestation sont
  présentes et qu'aucune observation bloquante n'est non résolue (`evaluateClosure`) ; sinon la transaction est refusée
  (`CLOSURE_PREREQUISITES`) et `GET /dossiers/:id/closure-check` explique quoi corriger.

## Gestion financière (L5, M09, CDC §14–15)

- Le dossier est un **centre de coût analytique** : `budget_lines` (prévisionnel / révisé par catégorie de coût
  paramétrable), `cost_entries` (ENGAGEMENT ou DEPENSE, une dépense pouvant solder un engagement, pièce justificative
  GED optionnelle), `time_entries` (heures × coût horaire **figé à la saisie**), `invoices` + `invoice_lines` +
  `payments`. Rien n'est supprimé : annulations motivées et auditées.
- `computeFinancials` (pur, testé) consolide : budget initial / révisé, engagé, engagé restant, réel, personnel,
  coût total, coût projeté (réel + engagé restant), écart, % de consommation, facturé, encaissé, reste dû,
  factures échues, marge brute, taux de marge, marge projetée, ventilation par catégorie (CA-07, CA-08).
- **Alerte de dépassement** : à chaque écriture, si la consommation atteint `finance.budget_alert_percent` (palier 1)
  ou 100 % (palier 2), notification FINANCE au propriétaire et à son N+1 (une fois par palier) + événement `BUDGET.ALERT` ;
  indicateur « Budget à risque » dans la Control Tower ; RM-011 : toute modification de budget est tracée avant/après.
- **Facturation** : brouillon → émission (numéro `FAC-AAAA-NNNNN` par séquence atomique, échéance par défaut) →
  règlements (mode, référence) → partiellement payée / payée ; statut effectif « impayée » quand l'échéance est dépassée ;
  relance des factures échues par le job de surveillance ; annulation impossible avec règlement.
- **Reporting** : `/finance/overview` (KPI dont délai moyen d'encaissement) et `/finance/report?groupBy=client|serviceType|branch|origin|orgUnit|owner|status`,
  toujours limités au périmètre de visibilité ; export CSV factures + règlements pour la comptabilité.
- Les agents imputent leur propre temps sans voir les coûts (permission `finance.read` requise pour les montants).

## SIG / composante géospatiale (L6, M10, CDC §16)

- **Objet foncier** (`land_objects`) : identifiant foncier (TF, lot…), type (parcelle, lot, îlot, emprise, point),
  localisation administrative, surface déclarée ; géométrie courante en colonne PostGIS `geometry(Geometry, 4326)`
  (Prisma `Unsupported`, écrite en SQL brut), surface et périmètre **calculés** (`ST_Area/ST_Perimeter` sur géographie),
  centroïde. Un dossier référence un ou plusieurs objets (`dossier_land_objects`, rôle : principal, riverain, résultat, référence).
- **Historique des géométries** : chaque modification crée une `land_geometry_version` (GeoJSON normalisé + colonne PostGIS,
  source, commentaire, mesures) ; rien n'est écrasé. Validation `ST_IsValid` + contrôle WGS 84 avant écriture.
- **Recherche** par identifiant foncier / nom / localité et **par zone** (`ST_Intersects` sur une emprise, index GiST) ;
  visibilité alignée sur le périmètre des dossiers liés.
- **Carte des dossiers** (`/map/dossiers`) : FeatureCollection des parcelles liées (ou point du dossier à défaut),
  filtrable par statut / succursale / emprise ; export GeoJSON de la vue, d'un dossier ou de l'historique d'un objet ;
  **import GeoJSON** rattaché à un dossier (identifiant lu dans les attributs, entités invalides signalées).
- **Couches cartographiques** paramétrables (`map_layers` : fonds XYZ OSM / Esri / OpenTopo, superpositions) et centre / zoom
  par défaut dans les paramètres ; **plans rattachés** à un objet foncier via `documents.landObjectId`.
- Web : page `/carte` (Leaflet, recherche, liste des dossiers dans la vue, sélection), onglet « Foncier & carte » du dossier
  (dessin polygone / point, saisie GeoJSON, nouvelle version, liaison d'un objet existant, import, historique, export).

## Prochains lots

- **L7/L8** : reporting consolidé, couche IA assistive.
