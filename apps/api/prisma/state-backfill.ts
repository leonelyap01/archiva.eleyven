/**
 * Calcul de l'état CDC v2.2 (E01 à E25) des dossiers qui n'ont encore aucun historique d'état : dossiers antérieurs
 * à la migration 20261202090000_cdc_v22_etats, ou créés directement en base par les jeux de démonstration.
 * Le même texte figure dans la migration ; le moteur affine ensuite l'état au premier événement du circuit.
 */
export const STATE_BACKFILL_SQL: string[] = [
  `UPDATE dossiers d SET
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
   WHERE NOT EXISTS (SELECT 1 FROM dossier_state_history h WHERE h."dossierId" = d.id)`,
  `INSERT INTO dossier_state_history (id, "dossierId", "fromState", "toState", "actorId", reason, automatic, "occurredAt")
   SELECT gen_random_uuid(), d.id, NULL, d.state, NULL, 'Reprise : état initial calculé lors de la mise en place des états du CDC v2.2', true, d."stateChangedAt"
   FROM dossiers d
   WHERE NOT EXISTS (SELECT 1 FROM dossier_state_history h WHERE h."dossierId" = d.id)`,
];
