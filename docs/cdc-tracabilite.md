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
| RM-007 observation critique bloquante | observations typées par gravité ; re-soumission (`OBSERVATIONS_OPEN`) et clôture bloquées si gravité ≥ `quality.blocking_severity` | unit + e2e L4 |
| RM-008 pas de suppression de version | `document_versions` immuables (fichier `wx`, SHA-256) ; correction = nouvelle version rattachée à l'observation | e2e CA-06 |
| RM-009 alerte SLA | `detectTriggers` (SLA_NEAR / SLA_OVERDUE) → escalade + notifications interne/e-mail, relances, remontée N+1 → N+2 → N+3 | unit + e2e CA-09 |
| RM-010 périmètre du supérieur | `ScopeService` + `/supervision/*` | e2e CA-04 |
| RM-011 audit budgétaire | `PUT /dossiers/:id/budget` → événement `BUDGET.UPDATED` avant/après par catégorie, motif | e2e L5 |
| RM-012 prérequis de clôture | toutes étapes terminées **et** documents exigés présents **et** aucune observation bloquante (`evaluateClosure`, `CLOSURE_PREREQUISITES`) | unit + e2e L4 |
| RM-013 suppressions logiques | `deactivatedAt`, `cancelledAt`, aucune route DELETE | — |
| RM-014 validation = utilisateur habilité + timestamp | `step_decisions` (acteur, `decidedAt`), permission `workflow.validate`, PN-04 | e2e US-007 |

## Critères d'acceptation (§29)

| Critère | Statut | Preuve |
|---|---|---|
| CA-01 identifiant unique, origine, timestamp | ✔ | `SIG-{SUCC}-{AAAA}-{NNNNN}` par séquence atomique ; e2e |
| CA-02 employé, rôle, étape, réception, échéance visibles | ✔ | fiche Dossier 360° onglet Workflow ; e2e |
| CA-03 trace avant/après des statuts | ✔ | `status_history` + `oldState/newState` ; e2e |
| CA-04 N+1 voit retards et inactivité | ✔ | `/supervision/overview` ; e2e |
| CA-05 contrôle → observations → retour d'étape | ✔ | session de contrôle avec checklist, observations codées, décision dérivée → `A_CORRIGER` ; e2e L4 |
| CA-06 nouvelle version sans suppression | ✔ | v1 toujours téléchargeable après dépôt de v2, empreintes distinctes ; e2e L4 |
| CA-07 budget/engagé/réel/écart | ✔ | `computeFinancials` : budget révisé, engagé (+ restant), réel, personnel, projeté, écart, % ; onglet Finances ; e2e L5 |
| CA-08 marge | ✔ | marge brute et taux à partir des factures émises et des coûts ; reporting par client / prestation / origine ; e2e L5 |
| CA-09 escalade tracée | ✔ | table `escalations` + événements `ESCALATION.CREATED/RAISED/REMINDED/ACKNOWLEDGED/RESOLVED`, notifications par niveau ; e2e |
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
| E15 Administration | `/admin` (utilisateurs, référentiels, paramètres, surveillance & e-mails) |
| E16 Audit | `/audit` |
| Notifications (M11) | `/notifications`, `/account/notifications`, cloche dans l'en-tête ; escalades : `/supervision` onglet « Escalades » |
| E08 Contrôle qualité | `/controls/[id]` (session de contrôle) |
| E09 Corrections | `/dossiers/[id]?tab=qualite` (observations, corrections, contre-contrôles, prérequis de clôture) |
| E10 GED | `/dossiers/[id]?tab=documents` |
| E11 Coûts · E12 Facturation | `/dossiers/[id]?tab=finance` ; consolidé : `/finance` (KPI, rentabilité par axe, factures, budgets à risque, export CSV) |
| E13 Carte SIG | `/carte` (dossiers et objets fonciers du périmètre, recherche par zone / identifiant, export) ; `/dossiers/[id]?tab=foncier` (objets liés, dessin, versions, import) |
| E14 Reporting | `/reporting` (KPI §18 avec évolution, tendances, backlog, CA par origine, comparatif par axe, drill-down, export CSV) |
| Assistant IA (M13) | `/assistant` (synthèse du jour, risques, anomalies, inactivité, prévisions de coût, tendances, recherche documentaire) ; résumé du dossier, suggestions d’affectation, préparation de contrôle |

## Mobile et intégrations (L9) → implémentation

| Exigence | Implémentation | Écran / accès |
|---|---|---|
| Interface mobile / PWA (§24), exploitable sur tablette (ENF-01) | manifeste, service worker, icônes ; page Terrain mobile ; mode hors connexion (file IndexedDB + `Idempotency-Key`) | `/terrain`, installation depuis le navigateur |
| Canaux « push et autres canaux intégrables » (§17) | Web Push chiffré (RFC 8291) authentifié VAPID (RFC 8292), SMS par passerelle HTTP ; file `channel_outbox` ; préférences par catégorie et par canal | Préférences de notification |
| Preuve terrain (§12, §16) | photo géolocalisée : `document_versions.captureLat/Lng/AccuracyM/capturedAt`, classe `PHOTO_TERRAIN` | Terrain, onglet Documents |
| Création par « canal intégré » (§7.2) | `POST /v1/dossier-requests` : client retrouvé ou créé, origine CLIENT (canal API) ou PARTENAIRE, doublon signalé, idempotent | API v1 |
| API documentées et versionnées (ENF-07) | préfixe `/v1`, OpenAPI dédiée `/v1/docs`, clés par cabinet (`sgt_<cabinet>.<secret>`, empreinte SHA-256, portées, expiration, révocation, compte de service tracé) | Administration › Intégrations |
| Export/intégration comptable (§15) | journal SYSCOHADA (ventes 411/706/443, trésorerie 521/571/mobile money, extournes), CSV ou JSON | Administration › Intégrations, `GET /v1/accounting/journal` |
| Intégrations événementielles | webhooks signés HMAC, catalogue d'événements en liste blanche, relances, désactivation automatique, protection SSRF | Administration › Intégrations |
| Agenda | flux ICS personnel à lien secret révocable (échéances des tâches et dossiers, rappel 24 h) | Préférences de notification |

## IA et innovation (§19) → implémentation

Principe : assistance **explicable**, **soumise aux droits** (périmètre, finances, pièces confidentielles) et **sans décision** :
chaque sortie liste ses facteurs, et les choix restent aux utilisateurs (un signal peut être écarté avec motif tracé).

| Exigence §19 | Implémentation (`apps/api/src/modules/ai`) | Écran |
|---|---|---|
| Résumé automatique d'un dossier | `GET /ai/dossiers/:id/summary` : situation, points d'attention, finances (si autorisé), faits marquants, prochaine action ; reformulation facultative par modèle externe | onglet Synthèse du dossier |
| Recherche dans la GED | index plein texte `ai_document_index` (config `sigtaf_fr` : français sans accents), texte extrait (TXT, CSV, JSON, XML/HTML, DOCX, ODT, PDF natif), thésaurus foncier (TF, ACD, ACP, CF, PV…), passages surlignés | `/assistant` › Recherche |
| Doublons et incohérences | règles : même client + prestation, même identifiant foncier, intitulés proches, parcelles superposées (PostGIS), fiches client ; surfaces, coordonnées hors Côte d'Ivoire, échéance irréaliste, étape contrôlée sans contrôle conforme, temps imputé par un non-affecté, clôturé non facturé, facture éloignée du devis | `/assistant` › Doublons et incohérences |
| Dossiers anormalement inactifs | inactivité comparée au centile (`ia.inactivity_quantile`) des intervalles d'activité de la même étape | `/assistant` › Inactivité |
| Prédiction du risque de retard | P(durée > échéance \| durée > temps écoulé) sur les étapes comparables (même prestation et étape, sinon même étape), ajustée (blocage, attente, corrections, inactivité, charge, rythme de l'exécutant) ; fin estimée et glissement du dossier | `/assistant` › Risques ; alerte préventive |
| Détection de dépassement de coût | coût final projeté : extrapolation selon l'avancement (SLA des étapes terminées) ou coût médian de la prestation, engagements inclus | `/assistant` › Prévisions de coût ; alerte |
| Suggestion d'affectation | score /100 : compétence (expérience de l'étape et de la prestation, délais, conformité), charge, disponibilité (retards, échéances, absence, connexion), proximité ; séparation des fonctions ; choix tracé (`aiSuggestion`) | fenêtre « Affecter » |
| Assistant de préparation de contrôle | critères souvent non conformes, observations à vérifier, historique de l'exécutant, pièces manquantes ou nouvelles | page de contrôle |
| Résumé managérial quotidien | `GET /ai/daily-brief` ; envoi chaque matin (notification + e-mail, catégorie « Assistant IA »), un par jour et par responsable | `/assistant` › Synthèse du jour |
| Tendances par succursale, prestation, équipe | régression linéaire pondérée sur les semaines complètes (respect SLA, taux de correction, délai, volume), seuils de significativité | `/assistant` › Tendances |

## Reporting et KPI (§18) → implémentation

| KPI | Dimensions demandées | Calcul (`reporting-rules.ts`) | Axes disponibles |
|---|---|---|---|
| Nombre de dossiers | global, direction, succursale, période | dossiers actifs sur la période (créés avant la fin, non clos avant le début), dont créés / clôturés | tous |
| Délai moyen | prestation, équipe, employé | création → clôture des dossiers clôturés sur la période (jours) | prestation, unité, collaborateur, succursale… |
| Taux de respect SLA | équipe, succursale, prestation | étapes terminées avant leur échéance / étapes terminées | idem |
| Temps d’inactivité | employé, dossier, étape | âge de la dernière activité des tâches ouvertes ; drill-down par dossier et étape | collaborateur |
| Taux de correction | prestation, équipe, contrôleur | contrôles non conformes / contrôles réalisés | prestation, unité, **contrôleur**, collaborateur contrôlé |
| Cycles de correction moyens | prestation / équipe | moyenne des cycles des travaux soumis à contrôle | prestation, unité |
| Coût moyen par dossier | prestation / succursale | dépenses + personnel des dossiers clôturés | prestation, succursale |
| Marge par dossier | client / prestation / origine | facturé HT − coût total, dossiers clôturés | client, prestation, origine |
| CA par origine | direct / succursale / recommandation / partenaire / apporteur | factures émises sur la période (HT) | origine |
| Productivité | employé / équipe | tâches d’exécution terminées, heures imputées, tâches par collaborateur actif | collaborateur, unité |
| Backlog | statut et priorité | dossiers ouverts (matrice statut × priorité) et tâches ouvertes par statut | — |
| Taux de dossiers bloqués | période / responsable | dossiers ayant connu un blocage (historique + blocages en cours) / dossiers actifs | propriétaire (responsable), succursale… |

- **Cockpits par niveau (M12)** : le périmètre est celui du moteur de visibilité (§6) — cabinet, succursale/direction, équipe, personnel ;
  hors vision globale, l’activité individuelle se limite aux collaborateurs supervisés. Les montants exigent `finance.report`.
- **Drill-down (§10)** : indicateur → dossiers → étape → collaborateur → date → problème (`GET /reporting/drilldown`), puis registre
  filtré (`/dossiers?periodFrom=…&periodTo=…&branchId=…`).
- **Évolution** : chaque KPI est comparé à la période précédente de même durée ; séries hebdomadaires ou mensuelles continues.
- Permissions `reporting.view` (tous les rôles standards, périmètre appliqué) et `reporting.export` (direction, managers, comptable, auditeur).

## Composante géospatiale (§16) → implémentation

| Exigence | Implémentation |
|---|---|
| Localisation administrative | `dossiers` + `land_objects` : région ou district autonome, département, sous-préfecture ou commune (colonne `district`), localité |
| Coordonnées géographiques | `dossiers.latitude/longitude` (héritées du centroïde de l'objet lié) |
| Géométrie parcelle / lot / îlot | `land_objects.geom` PostGIS WGS 84, surface et périmètre calculés |
| Association de plans et couches | `documents.landObjectId` ; `map_layers` paramétrables |
| Visualisation dossier sur carte | `/carte`, onglet Foncier & carte |
| Recherche par zone ou identifiant | `GET /land-objects?bbox=…&q=…` (index GiST) |
| Historique des géométries | `land_geometry_versions`, événement `LAND_GEOMETRY.VERSION_ADDED` |
| Export / import | GeoJSON (dossier, objet, vue carte ; import multipart ou JSON) — e2e L6 |

## Matrice de notification (§17) → implémentation

| Événement | Destinataires | Escalade |
|---|---|---|
| Nouveau dossier | propriétaire (`DOSSIER.CREATED`) | `NOT_RECEIVED` sur la 1re affectation |
| Dossier reçu / affectation | exécutant + N+1 (`ASSIGNMENT.CREATED`) | `NOT_RECEIVED` : affectataire → N+1 → N+2 |
| Blocage | responsable d'étape + N+1 (`ASSIGNMENT.BLOCKED`) | `BLOCKED` : responsable + N+1 → N+2 |
| SLA proche | — | `SLA_NEAR` : affectataire → N+1 → N+2 |
| SLA dépassé | — | `SLA_OVERDUE` : affectataire + N+1 → N+2 → N+3 |
| Contrôle à effectuer | contrôleurs désignés / responsable (`CONTROL.REQUESTED`) | `CONTROL_LATE` : contrôleurs + responsable → leurs N+1 |
| Correction demandée | correcteur + responsable (`CORRECTION.REQUESTED`) | `CORRECTION_LATE` : affectataire + responsable → N+1 |
| Validation requise | valideurs désignés / responsable (`VALIDATION.REQUESTED`) | `VALIDATION_LATE` : valideurs + responsable → leurs N+1 |

## Plateforme multi-cabinets (exploitation SaaS)

| Besoin | Implémentation |
|---|---|
| Plusieurs cabinets sur une même plateforme | Base plateforme `sigtaf_platform` (registre `tenants`) et une base PostgreSQL par cabinet |
| Cloisonnement strict des données | Base dédiée, `PrismaService` lié au cabinet du jeton, contrôle sous-domaine / jeton, GED rangée par cabinet (e2e « cloisonne strictement les cabinets ») |
| Inscription d'un cabinet | `/inscription`, `POST /platform/signup` (n° d'inscription à l'Ordre obligatoire et unique, code cabinet vérifié) |
| Vérification avant ouverture | Statut `PENDING` ; console `/plateforme/cabinets/[id]` : valider, ou refuser avec motif |
| Ouverture automatique de l'espace | `ProvisioningService` : création et migration de la base, référentiels, siège, compte gérant |
| Formules, quotas, échéances | `tenant-rules.ts` (`PLANS`, `accessState`), `QuotaService` (utilisateurs, stockage) ; lecture seule à expiration |
| Suspension, résiliation | `POST /platform/tenants/:id/suspend`, `reactivate`, `archive` ; données conservées |
| Traçabilité des décisions plateforme | `platform_events` append-only chaîné SHA-256, `/plateforme/journal` |
| Abonnement visible par le cabinet | `GET /auth/tenant`, Administration › Abonnement & quotas, bandeau d'échéance |
| Mise à jour de toutes les bases | `npm run tenants:migrate` (aussi exécuté au démarrage du conteneur API) |
