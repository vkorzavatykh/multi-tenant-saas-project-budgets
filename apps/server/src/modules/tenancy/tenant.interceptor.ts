import {
  type CallHandler,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  type NestInterceptor,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { and, type Database, eq, memberships, setTenantContext } from '@project-budgets/db';
import { from, lastValueFrom, type Observable } from 'rxjs';
import { DATABASE } from '../database/database.module.js';
import { isAllowed, type Permission } from './permissions.js';
import { TenantContext } from './tenant-context.js';

export const PERMISSION_KEY = Symbol('permission');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface TenantRequest {
  params: { organisationId?: string };
  user?: { id: string; email: string } | null;
}

/**
 * Runs a tenant route in one transaction (architecture §4): the user is set, the membership is checked
 * through RLS, and only then does the organisation from the URL become the tenant context (TEN-01).
 * Without a membership the answer is 404, as if the organisation didn't exist. The settings are
 * transaction-local, so they end with the request (TEN-04).
 */
@Injectable()
export class TenantInterceptor implements NestInterceptor {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly context: TenantContext,
    private readonly reflector: Reflector,
  ) {}

  intercept(execution: ExecutionContext, next: CallHandler<unknown>): Observable<unknown> {
    const request = execution.switchToHttp().getRequest<TenantRequest>();
    const userId = request.user?.id;
    const userEmail = request.user?.email ?? '';
    const organisationId = request.params.organisationId ?? '';
    const permission = this.reflector.getAllAndOverride<Permission | undefined>(PERMISSION_KEY, [
      execution.getHandler(),
      execution.getClass(),
    ]);
    if (!permission) {
      // Every tenant route states who may call it (ACC-01); a route without one is a bug.
      throw new InternalServerErrorException('Tenant route without @RequirePermission');
    }
    if (!userId) {
      throw new UnauthorizedException();
    }
    if (!UUID.test(organisationId)) {
      throw new NotFoundException();
    }

    return from(
      this.db.transaction(async (transaction) => {
        await setTenantContext(transaction, { userId, userEmail });
        const [membership] = await transaction
          .select({ role: memberships.role })
          .from(memberships)
          .where(
            and(eq(memberships.organisationId, organisationId), eq(memberships.userId, userId)),
          );
        if (!membership) {
          throw new NotFoundException();
        }
        await setTenantContext(transaction, { userId, userEmail, organisationId });
        if (!isAllowed(membership.role, permission)) {
          throw new ForbiddenException();
        }
        return this.context.run(
          { transaction, organisationId, userId, userEmail, role: membership.role },
          () => lastValueFrom(next.handle(), { defaultValue: undefined }),
        );
      }),
    );
  }
}
