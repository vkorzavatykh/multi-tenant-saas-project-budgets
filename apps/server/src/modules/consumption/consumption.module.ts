import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { Clock } from './clock.js';
import { DashboardController, ProjectConsumptionController } from './consumption.controller.js';
import { ConsumptionRepository } from './consumption.repository.js';
import { ConsumptionService } from './consumption.service.js';

/** Read models for the dashboard and the project page (architecture §9). */
@Module({
  imports: [CatalogModule],
  controllers: [DashboardController, ProjectConsumptionController],
  providers: [Clock, ConsumptionRepository, ConsumptionService],
})
export class ConsumptionModule {}
