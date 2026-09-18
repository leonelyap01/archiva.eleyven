// Chargé avant chaque suite Jest : variables minimales pour instancier l'application.
process.env.NODE_ENV = 'test';
process.env.TZ = 'UTC';
process.env.JWT_ACCESS_SECRET ??= 'test-secret-test-secret-test-secret';
process.env.JWT_ACCESS_TTL ??= '900';
process.env.REFRESH_TTL_DAYS ??= '1';
process.env.CORS_ORIGIN ??= 'http://localhost:3100';
process.env.TENANT_DATABASE_URL_TEMPLATE ??= 'postgresql://invalid/{db}';
// Aucun appel réel au modèle de langage pendant les tests (la clé éventuelle du .env est ignorée).
process.env.AI_PROVIDER = 'none';
process.env.WEBHOOKS_ALLOW_PRIVATE = 'true';
