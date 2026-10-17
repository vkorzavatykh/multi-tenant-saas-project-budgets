import { Module } from '@nestjs/common';
import { RecalculateWorker } from './recalculate.worker.js';
import { ValuationService } from './valuation.service.js';

/** Valuation and totals (ADR-011, ADR-012): the request's side. */
@Module({
  providers: [ValuationService],
  exports: [ValuationService],
})
export class ValuationModule {}

/** The worker's side: works the project.recalculate queue (RATE-03). */
@Module({
  providers: [RecalculateWorker],
})
export class RecalculateWorkerModule {}
