-- Profil Côte d'Ivoire : franc CFA BCEAO (XOF), TVA 18 %, carte centrée sur Abidjan.
ALTER TABLE "invoices" ALTER COLUMN "currency" SET DEFAULT 'XOF';

-- Les paramètres restés aux valeurs par défaut de l'ancien profil sont alignés ; les valeurs choisies par un cabinet sont conservées.
UPDATE "settings" SET "value" = '"XOF"'::jsonb WHERE "key" = 'billing.currency' AND "value" = '"XAF"'::jsonb;
UPDATE "settings" SET "value" = '18'::jsonb WHERE "key" = 'billing.default_tax_rate' AND "value" = '19.25'::jsonb;
UPDATE "settings" SET "value" = '5.345'::jsonb WHERE "key" = 'sig.default_lat' AND "value" = '4.05'::jsonb;
UPDATE "settings" SET "value" = '-4.012'::jsonb WHERE "key" = 'sig.default_lng' AND "value" = '9.7'::jsonb;
