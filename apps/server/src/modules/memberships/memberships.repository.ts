import { Injectable } from '@nestjs/common';
import { and, eq, memberships, organisations, sql, users } from '@project-budgets/db';
import type { Role } from '../tenancy/permissions.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import type { MemberDto } from './memberships.dto.js';

/** The current organisation's memberships. RLS limits every query to it. */
@Injectable()
export class MembershipsRepository {
  constructor(private readonly context: TenantContext) {}

  async list(): Promise<MemberDto[]> {
    const { transaction } = this.context.current;
    const rows = await transaction
      .select({
        userId: memberships.userId,
        name: users.name,
        email: users.email,
        role: memberships.role,
        joinedAt: memberships.createdAt,
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .orderBy(memberships.role, users.name);
    return rows.map((row) => ({ ...row, joinedAt: row.joinedAt.toISOString() }));
  }

  async find(userId: string): Promise<MemberDto | undefined> {
    return (await this.list()).find((member) => member.userId === userId);
  }

  /**
   * Locks the organisation's row until the request ends, so membership changes in one organisation
   * run one at a time: two owners demoting each other at once can't leave it without an owner (ACC-02).
   */
  async lockOrganisation(): Promise<void> {
    const { transaction, organisationId } = this.context.current;
    await transaction.execute(
      sql`select 1 from ${organisations} where ${organisations.id} = ${organisationId} for update`,
    );
  }

  async countOwners(): Promise<number> {
    const { transaction } = this.context.current;
    const [row] = await transaction
      .select({ owners: sql<number>`count(*)::int` })
      .from(memberships)
      .where(eq(memberships.role, 'owner'));
    return row?.owners ?? 0;
  }

  async changeRole(userId: string, role: Role): Promise<void> {
    const { transaction, organisationId } = this.context.current;
    await transaction
      .update(memberships)
      .set({ role })
      .where(and(eq(memberships.organisationId, organisationId), eq(memberships.userId, userId)));
  }

  async remove(userId: string): Promise<void> {
    const { transaction, organisationId } = this.context.current;
    await transaction
      .delete(memberships)
      .where(and(eq(memberships.organisationId, organisationId), eq(memberships.userId, userId)));
  }
}
