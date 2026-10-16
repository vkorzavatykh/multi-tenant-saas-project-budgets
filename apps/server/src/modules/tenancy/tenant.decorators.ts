import { applyDecorators, Controller, SetMetadata, UseInterceptors } from '@nestjs/common';
import { ApiParam } from '@nestjs/swagger';
import type { Permission } from './permissions.js';
import { PERMISSION_KEY, TenantInterceptor } from './tenant.interceptor.js';

/**
 * A controller for routes inside one organisation, under /api/orgs/:organisationId/<path>. Every
 * request runs in the tenant's transaction (TenantInterceptor).
 */
export function TenantController(path = ''): ClassDecorator {
  return applyDecorators(
    Controller(path ? `orgs/:organisationId/${path}` : 'orgs/:organisationId'),
    UseInterceptors(TenantInterceptor),
    ApiParam({ name: 'organisationId', format: 'uuid' }),
  );
}

/** The permission a tenant route needs (docs/domain.md §4, ACC-01). Every tenant route has one. */
export const RequirePermission = (permission: Permission) =>
  SetMetadata(PERMISSION_KEY, permission);
