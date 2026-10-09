import 'reflect-metadata';
import type { INestApplication, NestApplicationOptions } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ApiModule } from './api.module.js';

/**
 * Builds the HTTP API. Every route is under /api, because the edge (Vite, nginx, CloudFront)
 * forwards /api/* to the API unchanged (ADR-009).
 */
export async function createApi(options?: NestApplicationOptions): Promise<INestApplication> {
  const app = await NestFactory.create(ApiModule, options);
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  return app;
}
