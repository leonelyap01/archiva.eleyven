-- L7 — Reporting / Control Tower : index des bornes de période utilisées par les KPI (CDC §18).
CREATE INDEX "dossiers_createdAt_idx" ON "dossiers"("createdAt");
CREATE INDEX "dossiers_closedAt_idx" ON "dossiers"("closedAt");
CREATE INDEX "dossier_steps_completedAt_idx" ON "dossier_steps"("completedAt");
CREATE INDEX "assignments_completedAt_idx" ON "assignments"("completedAt");
CREATE INDEX "status_history_toStatus_occurredAt_idx" ON "status_history"("toStatus", "occurredAt");
CREATE INDEX "controls_completedAt_idx" ON "controls"("completedAt");
CREATE INDEX "invoices_issuedAt_idx" ON "invoices"("issuedAt");
