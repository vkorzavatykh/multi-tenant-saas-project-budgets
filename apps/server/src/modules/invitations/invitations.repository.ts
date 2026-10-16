import { Injectable } from '@nestjs/common';
import {
  and,
  eq,
  invitations,
  isNull,
  memberships,
  organisations,
  setTenantContext,
  sql,
  users,
} from '@project-budgets/db';
import type { Role } from '../tenancy/permissions.js';
import { TenantContext } from '../tenancy/tenant-context.js';

export interface Invitation {
  id: string;
  organisationId: string;
  email: string;
  role: Role;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

const columns = {
  id: invitations.id,
  organisationId: invitations.organisationId,
  email: invitations.email,
  role: invitations.role,
  expiresAt: invitations.expiresAt,
  acceptedAt: invitations.acceptedAt,
  revokedAt: invitations.revokedAt,
  createdAt: invitations.createdAt,
};

const open = and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt));
const sameEmail = (email: string) => sql`lower(${invitations.email}) = lower(${email})`;

@Injectable()
export class InvitationsRepository {
  constructor(private readonly context: TenantContext) {}

  // Inside the organisation (tenant routes).

  listOpen(): Promise<Invitation[]> {
    return this.context.current.transaction
      .select(columns)
      .from(invitations)
      .where(open)
      .orderBy(invitations.createdAt);
  }

  async isMember(email: string): Promise<boolean> {
    const rows = await this.context.current.transaction
      .select({ userId: memberships.userId })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(sql`lower(${users.email}) = lower(${email})`);
    return rows.length > 0;
  }

  /** The names for the email: the organisation's and the inviter's. */
  async names(): Promise<{ organisation: string; inviter: string }> {
    const { transaction, organisationId, userId } = this.context.current;
    const [organisation] = await transaction
      .select({ name: organisations.name })
      .from(organisations)
      .where(eq(organisations.id, organisationId));
    const [inviter] = await transaction
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, userId));
    return { organisation: organisation?.name ?? '', inviter: inviter?.name ?? '' };
  }

  /** INV-03: closes the address's open invitation, if there is one, before a new one is sent. */
  async revokeOpenFor(email: string): Promise<void> {
    await this.context.current.transaction
      .update(invitations)
      .set({ revokedAt: sql`now()` })
      .where(and(open, sameEmail(email)));
  }

  async insert(invitation: {
    id: string;
    email: string;
    role: Role;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<Invitation> {
    const { transaction, organisationId, userId } = this.context.current;
    const [created] = await transaction
      .insert(invitations)
      .values({ ...invitation, organisationId, invitedBy: userId })
      .returning(columns);
    if (!created) {
      throw new Error('The invitation wasn’t created');
    }
    return created;
  }

  /** Revokes an open invitation; returns it as it is now, or undefined if it isn't in this organisation. */
  async revoke(id: string): Promise<Invitation | undefined> {
    const { transaction } = this.context.current;
    await transaction
      .update(invitations)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(invitations.id, id), open));
    const [invitation] = await transaction
      .select(columns)
      .from(invitations)
      .where(eq(invitations.id, id));
    return invitation;
  }

  // Accepting, by the invitee, who isn't a member yet (a user route).

  /**
   * The invitation with this token hash. No organisation is set yet, so RLS shows only invitations
   * addressed to the signed-in user's verified email address (INV-02).
   */
  async findByTokenHash(tokenHash: string): Promise<Invitation | undefined> {
    const [invitation] = await this.context.user.transaction
      .select(columns)
      .from(invitations)
      .where(eq(invitations.tokenHash, tokenHash));
    return invitation;
  }

  /**
   * Makes the invitation's organisation the tenant context, then locks the invitation, so it can be
   * accepted once even when two requests race (INV-01). The invitation was found through the invitee
   * policy, so it is addressed to this user.
   */
  async enterAndLock(invitation: Invitation): Promise<Invitation | undefined> {
    const { transaction, userId, userEmail } = this.context.user;
    await setTenantContext(transaction, {
      userId,
      userEmail,
      organisationId: invitation.organisationId,
    });
    const [locked] = await transaction
      .select(columns)
      .from(invitations)
      .where(eq(invitations.id, invitation.id))
      .for('update');
    return locked;
  }

  async isMemberAlready(): Promise<boolean> {
    const { transaction, userId } = this.context.user;
    const rows = await transaction
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(eq(memberships.userId, userId));
    return rows.length > 0;
  }

  async accept(invitation: Invitation): Promise<void> {
    const { transaction, userId } = this.context.user;
    await transaction
      .insert(memberships)
      .values({ organisationId: invitation.organisationId, userId, role: invitation.role });
    await transaction
      .update(invitations)
      .set({ acceptedAt: sql`now()` })
      .where(eq(invitations.id, invitation.id));
  }
}
