import 'reflect-metadata';
import { type INestApplication, type NestApplicationOptions, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ApiModule } from './api.module.js';
import { publishOpenApiDocument } from './openapi.js';

/**
 * Applies the API's HTTP setup. Every route is under /api, because the edge (Vite, nginx, CloudFront)
 * forwards /api/* to the API unchanged (ADR-009). Request bodies are validated against their DTOs, and
 * unknown fields are rejected (docs/security.md §5).
 */
export function configureApi(app: INestApplication): INestApplication {
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.enableShutdownHooks();
  publishOpenApiDocument(app);
  return app;
}

/**
 * Builds the HTTP API. Nest's body parser is off because Better Auth reads the raw request; the auth
 * module adds JSON and form parsing back for every other route.
 */
export async function createApi(options?: NestApplicationOptions): Promise<INestApplication> {
  return configureApi(await NestFactory.create(ApiModule, { ...options, bodyParser: false }));
}
