import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module.js';
import { ValuationModule } from '../valuation/valuation.module.js';
import { ClientsController, PeopleController, ProjectsController } from './catalog.controller.js';
import { CatalogRepository } from './catalog.repository.js';
import { ProjectsService } from './projects.service.js';

/** Clients, projects with their budgets, and people (docs/domain.md §3). */
@Module({
  imports: [ValuationModule, BillingModule],
  controllers: [ClientsController, ProjectsController, PeopleController],
  providers: [CatalogRepository, ProjectsService],
  exports: [CatalogRepository],
})
export class CatalogModule {}
