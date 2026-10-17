import { Module } from '@nestjs/common';
import { AlertsModule } from './modules/alerts/alerts.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { BillingModule } from './modules/billing/billing.module.js';
import { StripeModule } from './modules/billing/stripe.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { ConsumptionModule } from './modules/consumption/consumption.module.js';
import { DatabaseModule } from './modules/database/database.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { ImportsModule } from './modules/imports/imports.module.js';
import { JobsModule } from './modules/jobs/jobs.module.js';
import { InvitationsModule } from './modules/invitations/invitations.module.js';
import { MembershipsModule } from './modules/memberships/memberships.module.js';
import { OrganisationsModule } from './modules/organisations/organisations.module.js';
import { RatesModule } from './modules/rates/rates.module.js';
import { StorageModule } from './modules/storage/storage.module.js';
import { TenancyModule } from './modules/tenancy/tenancy.module.js';

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    TenancyModule,
    AuditModule,
    HealthModule,
    OrganisationsModule,
    MembershipsModule,
    InvitationsModule,
    CatalogModule,
    RatesModule,
    ConsumptionModule,
    StorageModule,
    JobsModule.forRoot({ supervise: false }),
    ImportsModule,
    AlertsModule,
    StripeModule,
    BillingModule,
  ],
})
export class ApiModule {}
