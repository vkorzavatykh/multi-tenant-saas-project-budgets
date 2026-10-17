import { Module } from '@nestjs/common';
import { BillingWorkerModule } from './modules/billing/billing.module.js';
import { StripeModule } from './modules/billing/stripe.module.js';
import { DatabaseModule } from './modules/database/database.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { ImportWorkerModule } from './modules/imports/imports.module.js';
import { JobsModule } from './modules/jobs/jobs.module.js';
import { StorageModule } from './modules/storage/storage.module.js';
import { RecalculateWorkerModule } from './modules/valuation/valuation.module.js';

/** The worker: background jobs (architecture §5), and health endpoints on an internal port. */
@Module({
  imports: [
    DatabaseModule,
    HealthModule,
    StorageModule,
    JobsModule.forRoot({ supervise: true }),
    ImportWorkerModule,
    RecalculateWorkerModule,
    StripeModule,
    BillingWorkerModule,
  ],
})
export class WorkerModule {}
