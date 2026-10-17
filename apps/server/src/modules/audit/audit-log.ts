import { Injectable } from '@nestjs/common';
import { auditLog } from '@project-budgets/db';
import { TenantContext } from '../tenancy/tenant-context.js';

export interface AuditEntry {
  /** What happened, as `entity.verb`: `membership.role_changed`. */
  action: string;
  entity: 'organisation' | 'membership' | 'invitation' | 'project' | 'rate' | 'import' | 'alert';
  entityId: string;
  data?: Record<string, unknown>;
  /** Defaults to the current tenant; given where a request enters its organisation itself. */
  organisationId?: string;
}

/**
 * Writes audit entries in the request's own transaction (AUD-01): an entry and the change it records
 * commit together or not at all. The actor is the signed-in user.
 */
@Injectable()
export class AuditLog {
  constructor(private readonly context: TenantContext) {}

  async record(entry: AuditEntry): Promise<void> {
    const { transaction, userId } = this.context.user;
    await transaction.insert(auditLog).values({
      organisationId: entry.organisationId ?? this.context.current.organisationId,
      actorUserId: userId,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId,
      data: entry.data ?? {},
    });
  }
}
