import 'reflect-metadata';
import { loadDotEnv } from './config/env';

// Charge le .env de la racine du monorepo (les variables déjà présentes dans l'environnement priment).
loadDotEnv(__dirname);

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { PublicApiModule } from './modules/integrations/integrations.module';
import { requestContextMiddleware } from './common/context/request-context';
import { AllExceptionsFilter } from './common/errors/http-exception.filter';
import { loadEnv } from './config/env';

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  // Toute l'application raisonne en UTC ; l'affichage dans le fuseau du cabinet est fait côté client.
  process.env.TZ = 'UTC';

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cookieParser());
  app.use(requestContextMiddleware);
  app.enableCors({
    origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()),
    credentials: true,
    exposedHeaders: ['x-request-id', 'x-correlation-id', 'idempotent-replayed'],
    allowedHeaders: ['content-type', 'authorization', 'x-request-id', 'x-correlation-id', 'x-tenant', 'idempotency-key', 'x-api-key'],
  });
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();

  if (env.NODE_ENV !== 'production') {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('ARCHIVA API')
        .setDescription('Système de Gestion Intégré, de Traçabilité et d’Archivage de dossiers — plateforme multi-cabinets')
        .setVersion('0.1.0')
        .addBearerAuth()
        .build(),
    );
    SwaggerModule.setup('docs', app, doc);
  }

  // API d'intégration (ENF-07 : documentée et versionnée) : documentation publiée dans tous les environnements.
  const v1 = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('ARCHIVA — API d’intégration')
      .setDescription(
        'API versionnée pour les sites web, partenaires et logiciels comptables des cabinets.\n\n' +
          '**Authentification** : `Authorization: Bearer sgt_<cabinet>.<secret>` (clé créée par l’administrateur du cabinet, affichée une seule fois).\n\n' +
          '**Écritures** : en-tête `Idempotency-Key` (8 à 100 caractères) pour pouvoir renvoyer une requête sans créer de doublon.\n\n' +
          '**Webhooks** : chaque appel porte `X-Sigtaf-Event`, `X-Sigtaf-Delivery` et `X-Sigtaf-Signature: t=<horodatage>,v1=<HMAC-SHA256>` ; ' +
          'vérifier `HMAC_SHA256(secret, t + "." + corps brut)` et rejeter un horodatage de plus de 5 minutes. Relances : 1 min, 5 min, 15 min, 1 h, 3 h, 6 h, 12 h, 24 h.',
      )
      .setVersion('1.0')
      .addBearerAuth()
      .build(),
    { include: [PublicApiModule] },
  );
  SwaggerModule.setup('v1/docs', app, v1);

  await app.listen(env.API_PORT);
  Logger.log(`ARCHIVA API démarrée sur http://localhost:${env.API_PORT} (${env.NODE_ENV})`, 'Bootstrap');
}

void bootstrap();
