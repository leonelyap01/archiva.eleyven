# Architecture ARCHIVA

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

## Plateforme multi-cabinets (SaaS)

```
                 ┌──────────── base plateforme (sigtaf_platform) ─────────────┐
                 │ tenants (code, n° Ordre, statut, formule, quotas, échéances, │
                 │ dbName) · platform_users · platform_events (chaîné)         │
                 └───────────────▲────────────────────────────▲───────────────┘
                                 │ TenantRegistry (cache 30 s) │ ProvisioningService
 requête ─► JwtAuthGuard ─ tid du jeton ─► RequestContext.tenant               │ CREATE DATABASE
                                                  │                            │ migrate deploy
                          PrismaService (proxy) ──┴─► TenantDatabases (LRU)    │ bootstrap
                                                        │                      ▼
                                           sigtaf_t_<code_a>   sigtaf_t_<code_b>   …   (une base par cabinet)
```

- **Isolation physique** : chaque cabinet a sa base. Les services métier sont inchangés : `PrismaService` est un proxy
  qui délègue au client Prisma de la base du cabinet courant (AsyncLocalStorage). Tout accès hors contexte de cabinet
  lève une erreur. Les caches applicatifs (sessions, paramètres) sont clés par base ; la GED est rangée par cabinet.
- **Résolution du cabinet** : à la connexion, code saisi ou sous-domaine (`x-tenant` posé par le proxy web à partir de
  l'hôte, jamais par le client). Ensuite, le cabinet est porté par le jeton d'accès (`tid`) et par le jeton de
  rafraîchissement (`<code>~<aléa>`). Un écart entre jeton et sous-domaine est refusé (`TENANT_MISMATCH`).
- **États d'accès** (`tenant-rules.ts`) : en attente, suspendu, refusé ou résilié ferment l'accès. Un essai ou un
  abonnement échu (après 7 jours de grâce) passe l'espace en lecture seule (402 sur toute écriture). Une base non
  provisionnée répond 503.
- **Provisionnement** idempotent et réessayable : création de la base (`PROVISIONING_DATABASE_URL`, droit CREATEDB),
  `prisma migrate deploy`, référentiels (`bootstrapReferenceData` : permissions, rôles, workflows, prestations, classes
  documentaires, checklists, catégories de coûts, paramètres, couches), siège et direction, compte gérant
  (ADMIN + GEOMETRE_EXPERT), événement `CABINET.PROVISIONED` dans le journal du cabinet.
- **Jobs planifiés** (surveillance SLA / escalades, file d'e-mails) : itération sur les cabinets servis, un contexte par
  cabinet, erreurs isolées.
- **Console plateforme** : sessions opérateur distinctes (JWT d'audience `sigtaf-platform`, cookie `sigtaf_pt`),
  journal `platform_events` append-only et chaîné (vérification `GET /platform/events/verify`).
- **Quotas** (`QuotaService`) : utilisateurs actifs (création, réactivation) et stockage GED (dépôt de version).
- **Mises à jour** : `tenants:migrate` applique les migrations et réaligne les référentiels de chaque base.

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

## Reporting / Control Tower consolidée (L7, M12, CDC §18)

- `ReportingService` charge une fois les faits d'une période, restreints au périmètre (`ScopeService.dossierWhere`) :
  dossiers actifs, étapes terminées, travaux terminés, tâches ouvertes, contrôles, blocages (`status_history` + blocages
  en cours), temps imputé, factures émises, règlements, coûts des dossiers clôturés. Les requêtes filtrent par relation
  (`dossier: …`) plutôt que par listes d'identifiants, et s'appuient sur des index de bornes de période
  (migration `l7_reporting`).
- `reporting-rules.ts` (pur, testé) transforme ces faits en indicateurs (`computeIndicators`) et les répartit par axe
  (`splitFacts`) : l'activité d'une personne lui est attribuée sur l'axe « collaborateur », les contrôles au contrôleur.
- Endpoints : `GET /reporting/summary` (KPI, évolution vs période précédente, tendances, backlog, CA par origine),
  `/reporting/breakdown?dimension=…`, `/reporting/drilldown?metric=…[&dimension&key]`, `/reporting/export.csv`.
- Web : `/reporting` (filtres dans l'URL, graphiques SVG sans dépendance `components/charts.tsx`).

## IA assistive (L8, M13, CDC §19)

- **Moteur local** (`ai-stats.ts`, `ai-rules.ts`, purs et testés) : probabilités empiriques conditionnelles avec lissage,
  ajustements en log-odds traduits en points pour l'explication, régression linéaire pondérée, similarité de trigrammes,
  score de suggestion décomposé. Aucun modèle opaque ni apprentissage hors du cabinet : chaque base de cabinet fournit
  son propre historique.
- `AiInsightsService` : risques, coûts, inactivité, anomalies (dont PostGIS pour les parcelles superposées), tendances,
  synthèse ; job planifié (`AI_CRON`, itération sur les cabinets) qui tient à jour `ai_signals` (première et dernière
  détection, notification, résolution, mise à l'écart motivée) et envoie alertes préventives et synthèse du matin.
- `AiSearchService` : indexation incrémentale (dernière version de chaque document) dans `ai_document_index`
  (`tsvector` pondéré titre/contenu, index GIN), requête construite en groupes de synonymes, filtrage par périmètre,
  pièces confidentielles et suppression logique.
- `LlmService` : fournisseur externe facultatif (API Messages d'Anthropic), double verrou plateforme + cabinet,
  pseudonymisation, délai maximal, journalisation sans contenu, repli silencieux sur la réponse locale.

## Mobile et intégrations (L9)

- **Idempotence** : intercepteur global (`common/idempotency`) — pour toute écriture portant `Idempotency-Key`, la réponse
  est mémorisée par acteur (7 jours) et rejouée à l'identique ; une clé réutilisée pour une autre requête est refusée (422).
  Sert à la file hors ligne de l'application Terrain et aux intégrations.
- **Canaux mobiles** (`modules/mobile`) : `NotificationsService` alimente `channel_outbox` dans la transaction de la
  notification ; `ChannelsService` (job `INTEGRATIONS_CRON`, par cabinet) chiffre et envoie les push (`web-push.ts`, sans
  dépendance) et les SMS ; abonnements disparus révoqués automatiquement.
- **API publique** (`modules/integrations`, module `PublicApiModule` documenté séparément) : `ApiKeyGuard` résout le
  cabinet depuis la clé, vérifie l'empreinte et les portées, puis exécute la requête avec le compte de service de la clé
  (rôle `INTEGRATION`, exclu des licences et des listes d'utilisateurs, sans connexion interactive).
- **Webhooks** : curseur par point de réception sur la séquence du journal d'événements (`events.seq`), charge utile en
  liste blanche, signature `t=…,v1=HMAC`, relances espacées, secrets chiffrés AES-256-GCM, purge automatique.
- **PWA** : `public/sw.js` — réseau d'abord pour les pages et les données Terrain (repli hors ligne), cache des fichiers
  statiques versionnés en production, affichage des notifications push ; cache effacé à la déconnexion.

## Suite

- Le backlog du CDC (L0 → L9) est couvert. Pistes : paiement des abonnements (mobile money), MFA des opérateurs,
  sauvegarde / export complet par cabinet, OCR des pièces scannées, application native si des usages hors ligne plus
  lourds (cartographie hors connexion) le justifient.
- Plateforme : facturation automatisée des abonnements (paiement mobile), MFA des opérateurs, sauvegarde et
  restauration par cabinet, export complet des données d'un cabinet résilié.
