import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthSettingsModule } from '../auth/auth-settings.js';
import { SameOriginGuard } from './same-origin.guard.js';
import { TenantContext } from './tenant-context.js';
import { TenantInterceptor } from './tenant.interceptor.js';
import { UserInterceptor } from './user.interceptor.js';

/** The tenant context for API routes (ADR-006) and the same-origin check for state changes. */
@Global()
@Module({
  imports: [AuthSettingsModule],
  providers: [
    TenantContext,
    TenantInterceptor,
    UserInterceptor,
    { provide: APP_GUARD, useClass: SameOriginGuard },
  ],
  exports: [TenantContext, TenantInterceptor, UserInterceptor],
})
export class TenancyModule {}
