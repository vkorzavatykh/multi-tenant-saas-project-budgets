import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditLog } from '../audit/audit-log.js';
import { isAllowed, type Role } from '../tenancy/permissions.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { decideMembershipChange, type MembershipChange } from './membership-rules.js';
import type { MemberDto } from './memberships.dto.js';
import { MembershipsRepository } from './memberships.repository.js';

@Injectable()
export class MembershipsService {
  constructor(
    private readonly context: TenantContext,
    private readonly memberships: MembershipsRepository,
    private readonly audit: AuditLog,
  ) {}

  list(): Promise<MemberDto[]> {
    return this.memberships.list();
  }

  async changeRole(userId: string, role: Role): Promise<MemberDto> {
    const target = await this.lockedTarget(userId);
    await this.check({
      kind: 'changeRole',
      actorRole: await this.actorRoleNow(),
      targetRole: target.role,
      newRole: role,
      owners: await this.memberships.countOwners(),
    });
    await this.memberships.changeRole(userId, role);
    await this.audit.record({
      action: 'membership.role_changed',
      entity: 'membership',
      entityId: userId,
      data: { email: target.email, from: target.role, to: role },
    });
    return {
      userId: target.userId,
      name: target.name,
      email: target.email,
      role,
      joinedAt: target.joinedAt,
    };
  }

  async remove(userId: string): Promise<void> {
    const target = await this.lockedTarget(userId);
    await this.check({
      kind: 'remove',
      actorRole: await this.actorRoleNow(),
      targetRole: target.role,
      owners: await this.memberships.countOwners(),
    });
    await this.memberships.remove(userId);
    await this.audit.record({
      action: 'membership.removed',
      entity: 'membership',
      entityId: userId,
      data: { email: target.email, role: target.role },
    });
  }

  /** The caller leaves the organisation (ACC-02 still applies). */
  async leave(): Promise<void> {
    const { userId } = this.context.current;
    await this.memberships.lockOrganisation();
    const role = await this.currentRoleOf(userId);
    await this.check({
      kind: 'leave',
      actorRole: role,
      owners: await this.memberships.countOwners(),
    });
    await this.memberships.remove(userId);
    await this.audit.record({
      action: 'membership.left',
      entity: 'membership',
      entityId: userId,
      data: { role },
    });
  }

  /**
   * The caller's role once the organisation's row is locked. The role checked before the request waited
   * for the lock may be stale: a concurrent change can have demoted the caller in the meantime.
   */
  private async actorRoleNow(): Promise<Role> {
    const role = await this.currentRoleOf(this.context.current.userId);
    if (!isAllowed(role, 'manageMembers')) {
      throw new ForbiddenException();
    }
    return role;
  }

  private async currentRoleOf(userId: string): Promise<Role> {
    const member = await this.memberships.find(userId);
    if (!member) {
      // Removed while this request waited for the lock.
      throw new NotFoundException();
    }
    return member.role;
  }

  private async lockedTarget(userId: string): Promise<MemberDto> {
    await this.memberships.lockOrganisation();
    const target = await this.memberships.find(userId);
    if (!target) {
      throw new NotFoundException();
    }
    return target;
  }

  private check(change: MembershipChange): Promise<void> {
    switch (decideMembershipChange(change)) {
      case 'forbidden':
        throw new ForbiddenException('Only owners grant or remove the owner role');
      case 'lastOwner':
        throw new ConflictException('An organisation needs at least one owner');
      case 'allowed':
        return Promise.resolve();
    }
  }
}
