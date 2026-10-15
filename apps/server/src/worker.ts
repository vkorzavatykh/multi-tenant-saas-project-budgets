import 'reflect-metadata';
import type { INestApplication, NestApplicationOptions } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module.js';

/**
 * Applies the worker's HTTP setup. Its only routes are the health endpoints, served without a prefix
 * on an internal port that the edge never forwards to.
 */
export function configureWorker(app: INestApplication): INestApplication {
  app.enableShutdownHooks();
  return app;
}

/** Builds the job worker. */
export async function createWorker(options?: NestApplicationOptions): Promise<INestApplication> {
  return configureWorker(await NestFactory.create(WorkerModule, options));
}
