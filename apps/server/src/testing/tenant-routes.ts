import { type INestApplication, RequestMethod } from '@nestjs/common';
import { INTERCEPTORS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import { TenantInterceptor } from '../modules/tenancy/tenant.interceptor.js';

type Handler = (...args: unknown[]) => unknown;

/**
 * Every tenant route the app serves, as `METHOD /api/orgs/:organisationId/...`: the methods of every
 * controller that runs behind TenantInterceptor (@TenantController). Read from Nest's own metadata, so
 * the list can't fall behind the code.
 */
export function tenantRoutes(app: INestApplication): string[] {
  const discovery = app.get(DiscoveryService, { strict: false });
  const scanner = new MetadataScanner();
  const routes: string[] = [];
  for (const wrapper of discovery.getControllers()) {
    const controller = wrapper.metatype as { prototype: Record<string, Handler> } | null;
    if (!controller) {
      continue;
    }
    const interceptors = (Reflect.getMetadata(INTERCEPTORS_METADATA, controller) ??
      []) as unknown[];
    if (!interceptors.includes(TenantInterceptor)) {
      continue;
    }
    const base = String(Reflect.getMetadata(PATH_METADATA, controller) ?? '');
    for (const name of scanner.getAllMethodNames(controller.prototype)) {
      const handler = controller.prototype[name];
      const path = handler
        ? (Reflect.getMetadata(PATH_METADATA, handler) as string | undefined)
        : undefined;
      const method = handler
        ? (Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined)
        : undefined;
      if (path === undefined || method === undefined) {
        continue;
      }
      const url = ['api', base, path]
        .flatMap((part) => part.split('/'))
        .filter((segment) => segment !== '')
        .join('/');
      routes.push(`${RequestMethod[method]} /${url}`);
    }
  }
  return routes.sort();
}
