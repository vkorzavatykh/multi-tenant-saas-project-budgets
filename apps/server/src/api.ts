import 'reflect-metadata';
import type { INestApplication, NestApplicationOptions } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ApiModule } from './api.module.js';

/**
 * Applies the API's HTTP setup. Every route is under /api, because the edge (Vite, nginx, CloudFront)
 * forwards /api/* to the API unchanged (ADR-009).
 */
export function configureApi(app: INestApplication): INestApplication {
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  return app;
}

/** Builds the HTTP API. */
export async function createApi(options?: NestApplicationOptions): Promise<INestApplication> {
  return configureApi(await NestFactory.create(ApiModule, options));
}
