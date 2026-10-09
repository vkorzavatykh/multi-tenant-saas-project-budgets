import 'reflect-metadata';
import type { INestApplication, NestApplicationOptions } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module.js';

/**
 * Builds the job worker. Its only HTTP routes are the health endpoints, served on an internal port
 * that the edge never forwards to.
 */
export async function createWorker(options?: NestApplicationOptions): Promise<INestApplication> {
  const app = await NestFactory.create(WorkerModule, options);
  app.enableShutdownHooks();
  return app;
}
