import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { ValuationModule } from '../valuation/valuation.module.js';
import {
  PersonRatesController,
  ProjectRatesController,
  RatesController,
} from './rates.controller.js';
import { RatesRepository } from './rates.repository.js';
import { RatesService } from './rates.service.js';

/** Default and project rates with effective dates (docs/domain.md §5, RATE-01 … RATE-04). */
@Module({
  imports: [CatalogModule, ValuationModule],
  controllers: [PersonRatesController, ProjectRatesController, RatesController],
  providers: [RatesRepository, RatesService],
})
export class RatesModule {}
