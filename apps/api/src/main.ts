import 'reflect-metadata';
import { existsSync } from 'node:fs';
import path from 'node:path';

// Charge le .env de la racine du monorepo (les variables déjà présentes dans l'environnement priment).
for (const candidate of [path.resolve(__dirname, '../../../.env'), path.resolve(process.cwd(), '.env')]) {
  if (existsSync(candidate)) {
    process.loadEnvFile(candidate);
    break;
  }
}

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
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
    exposedHeaders: ['x-request-id', 'x-correlation-id'],
  });
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();

  if (env.NODE_ENV !== 'production') {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('SIGTAF API')
        .setDescription('Système Intégré de Gestion, Traçabilité, Administration et Foncier — lots L0 à L2')
        .setVersion('0.1.0')
        .addBearerAuth()
        .build(),
    );
    SwaggerModule.setup('docs', app, doc);
  }

  await app.listen(env.API_PORT);
  Logger.log(`SIGTAF API démarrée sur http://localhost:${env.API_PORT} (${env.NODE_ENV})`, 'Bootstrap');
}

void bootstrap();
