import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable } from '@nestjs/common';
import type { Transaction } from '@project-budgets/db';
import type { Role } from './permissions.js';

/** A signed-in user's request and the transaction everything in it uses (ADR-006). */
export interface UserScope {
  readonly transaction: Transaction;
  readonly userId: string;
  /** Verified: sign-in requires it (P3-01). */
  readonly userEmail: string;
}

/** A request or job inside one organisation. */
export interface TenantScope extends UserScope {
  readonly organisationId: string;
  readonly role: Role;
}

const storage = new AsyncLocalStorage<UserScope | TenantScope>();

function isTenantScope(scope: UserScope | TenantScope): scope is TenantScope {
  return 'organisationId' in scope && 'role' in scope;
}

/**
 * The request-scoped context. Repositories take their transaction from here, never from the pool, so
 * every query runs with the request's settings and RLS applies.
 */
@Injectable()
export class TenantContext {
  run<T>(scope: UserScope | TenantScope, work: () => Promise<T>): Promise<T> {
    return storage.run(scope, work);
  }

  /** The user and the transaction, in user routes (no organisation yet) and in tenant routes. */
  get user(): UserScope {
    const scope = storage.getStore();
    if (!scope) {
      throw new Error('No request context: this code runs outside a user or tenant route');
    }
    return scope;
  }

  /** The organisation, the role and the transaction, in tenant routes and jobs. */
  get current(): TenantScope {
    const scope = this.user;
    if (!isTenantScope(scope)) {
      throw new Error('No tenant context: this code runs outside a tenant route or job');
    }
    return scope;
  }
}
