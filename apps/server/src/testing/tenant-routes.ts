import { type INestApplication, RequestMethod } from '@nestjs/common';
import { INTERCEPTORS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import { SIGNED_REQUEST } from '../modules/tenancy/same-origin.guard.js';
import { TenantInterceptor } from '../modules/tenancy/tenant.interceptor.js';

type Handler = (...args: unknown[]) => unknown;

interface Route {
  /** `METHOD /api/...` */
  route: string;
  controller: object;
  handler: Handler;
}

/** Every route the app serves, read from Nest's own metadata, so a list can't fall behind the code. */
function routes(app: INestApplication): Route[] {
  const discovery = app.get(DiscoveryService, { strict: false });
  const scanner = new MetadataScanner();
  const found: Route[] = [];
  for (const wrapper of discovery.getControllers()) {
    const controller = wrapper.metatype as { prototype: Record<string, Handler> } | null;
    if (!controller) {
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
      if (!handler || path === undefined || method === undefined) {
        continue;
      }
      const url = ['api', base, path]
        .flatMap((part) => part.split('/'))
        .filter((segment) => segment !== '')
        .join('/');
      found.push({ route: `${RequestMethod[method]} /${url}`, controller, handler });
    }
  }
  return found;
}

/**
 * Every tenant route, as `METHOD /api/orgs/:organisationId/...`: the methods of every controller that
 * runs behind TenantInterceptor (@TenantController).
 */
export function tenantRoutes(app: INestApplication): string[] {
  return routes(app)
    .filter(({ controller }) =>
      ((Reflect.getMetadata(INTERCEPTORS_METADATA, controller) ?? []) as unknown[]).includes(
        TenantInterceptor,
      ),
    )
    .map(({ route }) => route)
    .sort();
}

/** The routes that skip the origin check because they verify a signature instead (@SignedRequest). */
export function signedRoutes(app: INestApplication): string[] {
  return routes(app)
    .filter(
      ({ controller, handler }) =>
        Reflect.getMetadata(SIGNED_REQUEST, handler) === true ||
        Reflect.getMetadata(SIGNED_REQUEST, controller) === true,
    )
    .map(({ route }) => route)
    .sort();
}
