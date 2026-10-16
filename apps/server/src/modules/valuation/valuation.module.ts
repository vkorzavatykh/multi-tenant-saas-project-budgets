import { Module } from '@nestjs/common';
import { ValuationService } from './valuation.service.js';

/** Valuation and totals (ADR-011, ADR-012). */
@Module({
  providers: [ValuationService],
  exports: [ValuationService],
})
export class ValuationModule {}
