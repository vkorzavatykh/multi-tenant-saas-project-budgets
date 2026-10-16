import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable } from '@nestjs/common';
import type { Transaction } from '@project-budgets/db';
import type { Role } from './permissions.js';

/** The tenant a request or job runs for, and the transaction everything in it uses (ADR-006). */
export interface TenantScope {
  readonly transaction: Transaction;
  readonly organisationId: string;
  readonly userId: string;
  readonly role: Role;
}

const storage = new AsyncLocalStorage<TenantScope>();

/**
 * The request-scoped tenant context. Repositories take their transaction from here, never from the
 * pool, so every query runs with the tenant's settings and RLS applies.
 */
@Injectable()
export class TenantContext {
  run<T>(scope: TenantScope, work: () => Promise<T>): Promise<T> {
    return storage.run(scope, work);
  }

  get current(): TenantScope {
    const scope = storage.getStore();
    if (!scope) {
      throw new Error('No tenant context: this code runs outside a tenant route or job');
    }
    return scope;
  }
}
