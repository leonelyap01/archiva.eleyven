-- Plateforme déployée en Côte d'Ivoire : pays par défaut et registre du commerce (RCCM).
ALTER TABLE "tenants" ADD COLUMN "tradeRegister" VARCHAR(60);
ALTER TABLE "tenants" ALTER COLUMN "country" SET DEFAULT 'CI';
UPDATE "tenants" SET "country" = 'CI' WHERE "country" = 'CM';
