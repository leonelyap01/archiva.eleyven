# ARCHIVA — Système de Gestion Intégré, de Traçabilité et d’Archivage de dossiers

Plateforme SaaS **multi-cabinets** pour les Géomètres-Experts de **Côte d’Ivoire** (chaque cabinet, avec ses agences,
dispose de son espace et de **sa propre base de données**), réalisée d'après le
[cahier des charges maître V1.0](CDC_SIGTAF_MAITRE_V1_0-1.docx). Ce dépôt couvre **l’ensemble du backlog (lots L0 → L9)**
du backlog (§32) : IAM et référentiels, création/qualification/registre des dossiers, workflow,
affectations, statuts horodatés, Event Log, Control Tower, notifications multi-canal, relances et
escalades hiérarchiques planifiées (matrice §17), GED versionnée avec empreintes, contrôle qualité
structuré (checklists, non-conformités, corrections rattachées, contre-contrôle, prérequis de clôture
RM-012), gestion financière (budget, engagements, dépenses, temps, alertes, facturation, encaissements,
marge, reporting, export comptable) et **SIG** : objets fonciers avec géométries PostGIS versionnées,
carte des dossiers, recherche par zone ou identifiant foncier, couches paramétrables, plans rattachés,
import/export GeoJSON, et **reporting / Control Tower consolidée** : KPI du §18 par période et par
niveau hiérarchique, tendances, comparatif des agences, prestations, équipes et contrôleurs,
drill-down jusqu’au dossier et export CSV, et une **couche IA assistive et explicable** : résumé de dossier,
recherche documentaire plein texte (thésaurus foncier), doublons et incohérences, inactivité anormale, risque de
retard, dépassement de coût prévu, suggestion d’affectation, préparation de contrôle, synthèse managériale
quotidienne et tendances par agence, prestation et équipe ; enfin l’**usage mobile et les intégrations** : application
installable (PWA) avec page Terrain utilisable hors connexion, photos géolocalisées, notifications push et SMS, API
d’intégration versionnée par clé, webhooks signés, export comptable SYSCOHADA et agenda des échéances (ICS).

## Plateforme multi-cabinets

- **Une base PostgreSQL par cabinet** (`sigtaf_t_<code>`) et une base **plateforme** (`sigtaf_platform`) :
  registre des cabinets, formules et quotas, opérateurs, journal plateforme chaîné.
- **Inscription en ligne** (`/inscription`) : fiche du cabinet avec n° d'inscription à l'Ordre, code cabinet,
  formule, compte du gérant. La demande reste « à valider ».
- **Console plateforme** (`/plateforme`, session opérateur distincte) : vérification puis validation ;
  la base du cabinet est alors **créée, migrée et initialisée automatiquement** (référentiels, siège, compte gérant).
  Refus, suspension, réactivation, résiliation, formule, quotas, échéances, consommation et journal y sont gérés.
- **Connexion par cabinet** : code cabinet sur l'écran de connexion, ou sous-domaine `<code>.<ROOT_DOMAIN>`.
  Le jeton de session porte le cabinet ; un jeton présenté sur un autre cabinet est refusé.
- **Formules et quotas** : Essai (30 j), Essentiel, Professionnel, Entreprise. Utilisateurs actifs et stockage GED
  plafonnés. Essai ou abonnement échu : espace en **consultation seule**. Cabinet suspendu : accès fermé.

## Profil Côte d’Ivoire

| Élément | Valeur par défaut (modifiable par chaque cabinet) |
|---|---|
| Devise | XOF, franc CFA BCEAO (affiché « FCFA ») |
| TVA | 18 % |
| Fuseau horaire | Africa/Abidjan |
| Découpage administratif | région ou district autonome, département, sous-préfecture ou commune, localité |
| Pièces foncières | TF, ACD, ACP, lettre d’attribution, certificat foncier, attestation villageoise |
| Types de dossiers prêts à l’emploi | dossiers techniques de morcellement, de fusion, d’immatriculation et de copropriété ; certificat de localisation (pièces à fournir, workflow et documents de clôture adaptables par cabinet) |
| Inscription d’un cabinet | n° au tableau de l’Ordre des Géomètres-Experts de Côte d’Ivoire, NCC, RCCM |
| Carte | centrée sur la ville du cabinet (Abidjan par défaut) |

Le profil est défini dans `apps/api/src/modules/platform/country-profile.ts` et `apps/web/lib/country.ts`.
Les listes de pièces et les checklists sont des propositions : chaque cabinet les ajuste dans l’administration.

## Pile technique

| Couche | Choix |
|---|---|
| API | NestJS 11 · Prisma 6 · PostgreSQL 16 + PostGIS · Zod · JWT + refresh rotatif · Argon2 |
| Web | Next.js 15 (App Router) · React 19 · TanStack Query · Tailwind CSS 4 |
| Infra | Docker Compose (base ; profil `full` pour API + web conteneurisés) |

## Démarrage (développement)

```bash
cp .env.example .env            # puis changer POSTGRES_PASSWORD / JWT_ACCESS_SECRET
npm install
npm run db:up                   # PostgreSQL + PostGIS sur 127.0.0.1:54329
docker compose up -d mailpit    # SMTP de dev : e-mails capturés sur http://localhost:8026
npm run prisma:generate -w apps/api          # clients Prisma cabinet + plateforme
npm run platform:migrate:deploy -w apps/api  # base plateforme (créée par infra/postgres/init sur un volume neuf)
npm run migrate:dev -w apps/api              # base du cabinet de démonstration (DATABASE_URL)
npm run seed -w apps/api                     # référentiels, organisation, dossiers et 12 mois d’historique de démonstration
npm run platform:seed -w apps/api            # opérateur plateforme + enregistrement du cabinet « demo »
npm run dev:api                              # http://localhost:4100  (Swagger : /docs)
npm run dev:web                              # http://localhost:3100
```

Sur un volume PostgreSQL existant, créer la base plateforme une fois :
`docker exec sigtaf-db createdb -U sigtaf sigtaf_platform`.

| Espace | Adresse | Identifiants |
|---|---|---|
| Cabinet de démonstration | http://localhost:3100/login avec le code cabinet `demo` (ou http://demo.localhost:3100) | comptes ci-dessous |
| Console plateforme | http://localhost:3100/plateforme | `PLATFORM_ADMIN_EMAIL` / `PLATFORM_ADMIN_PASSWORD` |
| Inscription d'un cabinet | http://localhost:3100/inscription | — |

Comptes du cabinet `demo` (mot de passe commun : `SEED_DEFAULT_PASSWORD`, `ChangeMoi!2026` par défaut) :

| Compte | Niveau / rôle | Usage |
|---|---|---|
| `admin@sigtaf.local` | ADMIN | administration complète |
| `dg@sigtaf.local`, `pdg@sigtaf.local` | DG / PDG | vision consolidée |
| `dir.technique@sigtaf.local` | Direction + Géomètre-Expert | pilotage, validation |
| `chef.topo@sigtaf.local`, `chef.foncier@sigtaf.local` | N+1 (MANAGER) | affectation, supervision, contrôle |
| `expert@sigtaf.local` | Géomètre-Expert | validation des livrables |
| `controle@sigtaf.local` | Contrôleur | contrôle qualité |
| `agent1@…`, `agent2@…`, `agent3@…`, `agent.yam@…` | Employés | traitement des tâches |
| `resp.yam@…` (Yamoussoukro), `resp.bke@…` (Bouaké) | Direction d’agence | périmètre agence |
| `commercial@sigtaf.local` | Commercial | création de dossiers, clients |
| `auditeur@sigtaf.local` | Auditeur | lecture globale, vérification d'intégrité |
| `compta@sigtaf.local` | Comptable | factures, règlements, reporting, export comptable |

Le reporting (`/reporting`) s’adapte au périmètre : vision consolidée pour `admin`, `dg`, `pdg` et `auditeur`,
agence pour `resp.yam` / `resp.bke`, équipe pour `chef.topo` / `chef.foncier`, activité personnelle pour les agents.
Le seed ajoute environ 110 dossiers clôturés sur 12 mois (étapes, contrôles, blocages, temps, dépenses, factures,
règlements) pour que les tendances soient lisibles.

## Assistant IA (L8)

- **Local par défaut** : statistiques explicables sur l’historique du cabinet (durées réelles des étapes, intervalles
  d’activité, contrôles, coûts) ; aucune donnée ne quitte la plateforme. Chaque résultat affiche ses facteurs.
- **Modèle de langage facultatif** (reformulation des résumés) : `AI_PROVIDER=anthropic`, `AI_API_KEY`, `AI_MODEL`
  côté plateforme, puis activation par chaque cabinet (paramètre `ia.llm_enabled`). Identités masquées avant envoi,
  appels journalisés (`AI.LLM_REQUEST`) sans leur contenu.
- **Automatisations** (`AI_CRON`, par défaut toutes les heures) : indexation des nouvelles pièces, alertes préventives
  (risque de retard ≥ `ia.delay_risk_alert_percent`, coût projeté ≥ `ia.cost_overrun_alert_percent`), enregistrement des
  anomalies, et synthèse du matin (`ia.daily_brief_hour`, heure d’Abidjan) aux responsables.
- Permissions `ai.use` (tous les rôles) et `ai.insights` (direction, responsables, géomètres-experts, comptabilité, audit).
- Écran `/assistant`, résumé dans l’onglet Synthèse du dossier, suggestions dans « Affecter », préparation dans la page de contrôle.
- La recherche lit le texte des fichiers texte, PDF natifs, DOCX et ODT ; les scans (PDF image) ne sont pas lus (pas d’OCR).

## Mobile et intégrations (L9)

- **Application installable (PWA)** : manifeste, icônes, service worker (`apps/web/public/sw.js`) ; page **Terrain**
  (`/terrain`) pensée pour le téléphone : tâches du jour, itinéraire vers la parcelle, appel du client, changement de
  statut, **photo géolocalisée** (position GNSS, précision, date de prise de vue), saisie du temps.
- **Hors connexion** : les données de la page Terrain restent consultables ; les actions sont mises en file (IndexedDB)
  puis envoyées au retour du réseau avec une clé d’idempotence (`Idempotency-Key`) — jamais de doublon.
- **Notifications push** (Web Push chiffré, VAPID) : `npm run push:keys -w apps/api` puis `WEB_PUSH_PUBLIC_KEY` /
  `WEB_PUSH_PRIVATE_KEY` ; activation par appareil dans « Préférences de notification ». **SMS** via une passerelle HTTP
  (`SMS_PROVIDER=http`, `SMS_API_URL`, `SMS_API_TOKEN`), réservés aux priorités haute et critique.
- **API d’intégration v1** documentée sur `/v1/docs` (OpenAPI) : suivi des dossiers, **dépôt de demandes** (site web,
  partenaire), journal comptable. Clés créées dans Administration › Intégrations (affichées une seule fois, portées,
  révocation, partenaire rattaché).
- **Webhooks** : événements choisis (dossier créé, qualifié, clôturé, étape, facture, règlement…) envoyés signés
  (`X-Sigtaf-Signature: t=…,v1=HMAC-SHA256`), relances de 1 min à 24 h, destinations internes interdites (SSRF),
  secrets chiffrés (`DATA_ENCRYPTION_KEY`).
- **Export comptable SYSCOHADA** (journaux ventes et trésorerie, comptes dans les paramètres `compta.*`) et **agenda ICS**
  personnel (Mon compte › Préférences de notification).

## Tests

```bash
npm run test:unit -w apps/api   # règles pures : affectations, escalades, qualité, finance, SIG, reporting, IA, Web Push, intégrations, SaaS
npm run test:e2e  -w apps/api   # CA-01 → CA-10 (cabinet demo) + inscription, provisionnement, cloisonnement, quotas
```

## Mises à jour de version

Chaque nouvelle version met à jour **toutes** les bases cabinet (migrations et réalignement des rôles et permissions) :

```bash
npm run platform:migrate:deploy -w apps/api
npm run tenants:migrate -w apps/api            # ou, pour quelques cabinets : npm run tenants:migrate -w apps/api -- <code> <code>
```

## Déploiement conteneurisé

```bash
docker compose --profile full up -d --build
```

Au démarrage, l'API migre la base plateforme, crée l'opérateur initial, met à jour toutes les bases cabinet puis
démarre. Le web est servi sur `WEB_PORT`, l'API sur `API_PORT` (liés à 127.0.0.1). Placer devant un reverse proxy TLS
avec un certificat générique `*.ROOT_DOMAIN` pour les sous-domaines des cabinets. L'utilisateur PostgreSQL de
provisionnement (`PROVISIONING_DATABASE_URL`) doit disposer du droit `CREATEDB` et pouvoir créer l'extension PostGIS.
En production, laisser `DEMO_TENANT_SLUG` / `DEMO_TENANT_DB` vides et changer `PLATFORM_ADMIN_PASSWORD`.

## Structure

```
apps/api/prisma/schema.prisma      modèle de données (CDC §20) et migrations (triggers Event Log)
apps/api/prisma/platform/          schéma et migrations de la base plateforme (cabinets, opérateurs, journal)
apps/api/src/common/               contexte de requête, Event Log, Prisma, validation, erreurs
apps/api/src/common/tenancy        registre des cabinets, client Prisma par cabinet (LRU), quotas
apps/api/src/modules/platform      inscription, provisionnement, console plateforme, règles SaaS, bootstrap cabinet
apps/api/src/cli                   platform-seed, migrate-tenants
apps/api/src/modules/auth          connexion, sessions, garde JWT, RBAC (@RequirePermission)
apps/api/src/modules/scope         moteur de visibilité (périmètre hiérarchique, délégations)
apps/api/src/modules/dossiers      création, origine, doublons, checklist, qualification, annulation
apps/api/src/modules/workflow      étapes, affectations, transitions, contrôle/validation, réaffectation
apps/api/src/modules/supervision   Control Tower, suivi par employé, « attirer l'attention »
apps/api/src/modules/notifications notifications internes + file d'e-mails (outbox, envoi planifié), préférences
apps/api/src/modules/monitoring    détection des seuils (flags.ts), matrice d'escalade (escalation-rules.ts), job cron
apps/api/src/modules/documents     GED : classes documentaires, documents, versions immuables (SHA-256), validation, téléchargement journalisé
apps/api/src/modules/quality       checklists de contrôle, sessions de contrôle / contre-contrôle, observations, corrections, clôture
apps/api/src/modules/finance       budget, engagements/dépenses, temps imputé, factures, règlements, reporting, export CSV (finance-rules.ts pur)
apps/api/src/modules/sig           objets fonciers PostGIS, versions de géométrie, liens dossier, carte, recherche par zone, import/export GeoJSON, couches
apps/web/components/map            carte Leaflet (fonds paramétrables, entités GeoJSON, sélection, dessin polygone / point)
apps/api/src/common/storage        stockage des fichiers (système de fichiers STORAGE_DIR ; remplaçable par S3/MinIO)
apps/api/src/modules/audit         recherche d'événements, chronologie, vérification de la chaîne
apps/web/app                       écrans E01 (tableau de bord), E02 (Control Tower), E03/E04/E05/E06/E07, E15, E16
docs/                              architecture, correspondance CDC ↔ implémentation, API
```

Voir [docs/architecture.md](docs/architecture.md) et [docs/cdc-tracabilite.md](docs/cdc-tracabilite.md).
