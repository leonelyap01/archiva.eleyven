# SIGTAF — Système Intégré de Gestion, Traçabilité, Administration et Foncier

Plateforme métier d'un cabinet de Géomètre-Expert et de ses succursales, réalisée d'après le
[cahier des charges maître V1.0](CDC_SIGTAF_MAITRE_V1_0-1.docx). Ce dépôt couvre les **lots L0 → L6**
du backlog (§32) : IAM et référentiels, création/qualification/registre des dossiers, workflow,
affectations, statuts horodatés, Event Log, Control Tower, notifications multi-canal, relances et
escalades hiérarchiques planifiées (matrice §17), GED versionnée avec empreintes, contrôle qualité
structuré (checklists, non-conformités, corrections rattachées, contre-contrôle, prérequis de clôture
RM-012), gestion financière (budget, engagements, dépenses, temps, alertes, facturation, encaissements,
marge, reporting, export comptable) et **SIG** : objets fonciers avec géométries PostGIS versionnées,
carte des dossiers, recherche par zone ou identifiant foncier, couches paramétrables, plans rattachés,
import/export GeoJSON.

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
npm run migrate:dev -w apps/api # crée le schéma + triggers d'intégrité
npm run seed -w apps/api        # référentiels, organisation et dossiers de démonstration
npm run dev:api                 # http://localhost:4100  (Swagger : /docs)
npm run dev:web                 # http://localhost:3100
```

Comptes de démonstration (mot de passe commun : `SEED_DEFAULT_PASSWORD`, `ChangeMoi!2026` par défaut) :

| Compte | Niveau / rôle | Usage |
|---|---|---|
| `admin@sigtaf.local` | ADMIN | administration complète |
| `dg@sigtaf.local`, `pdg@sigtaf.local` | DG / PDG | vision consolidée |
| `dir.technique@sigtaf.local` | Direction + Géomètre-Expert | pilotage, validation |
| `chef.topo@sigtaf.local`, `chef.foncier@sigtaf.local` | N+1 (MANAGER) | affectation, supervision, contrôle |
| `expert@sigtaf.local` | Géomètre-Expert | validation des livrables |
| `controle@sigtaf.local` | Contrôleur | contrôle qualité |
| `agent1@…`, `agent2@…`, `agent3@…`, `agent.yde@…` | Employés | traitement des tâches |
| `resp.yde@…`, `resp.baf@…` | Direction de succursale | périmètre succursale |
| `commercial@sigtaf.local` | Commercial | création de dossiers, clients |
| `auditeur@sigtaf.local` | Auditeur | lecture globale, vérification d'intégrité |
| `compta@sigtaf.local` | Comptable | factures, règlements, reporting, export comptable |

## Tests

```bash
npm run test:unit -w apps/api   # machine à états des affectations (sans base)
npm run test:e2e  -w apps/api   # parcours complet CA-01 → CA-10 sur la base seedée
```

## Déploiement conteneurisé

```bash
docker compose --profile full up -d --build
```

L'API applique `prisma migrate deploy` au démarrage ; le web est servi sur `WEB_PORT`, l'API sur `API_PORT`
(liés à 127.0.0.1 : placer un reverse proxy TLS devant). Le seed reste une opération manuelle :
`docker compose exec api node -r ts-node/register/transpile-only prisma/seed.ts` n'est pas fourni en prod ; exécuter le seed depuis un poste ayant accès à la base.

## Structure

```
apps/api/prisma/schema.prisma      modèle de données (CDC §20) et migrations (triggers Event Log)
apps/api/src/common/               contexte de requête, Event Log, Prisma, validation, erreurs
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
