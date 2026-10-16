import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '../tenancy/permissions.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { decideMembershipChange, type MembershipChange } from './membership-rules.js';
import type { MemberDto } from './memberships.dto.js';
import { MembershipsRepository } from './memberships.repository.js';

@Injectable()
export class MembershipsService {
  constructor(
    private readonly context: TenantContext,
    private readonly memberships: MembershipsRepository,
  ) {}

  list(): Promise<MemberDto[]> {
    return this.memberships.list();
  }

  async changeRole(userId: string, role: Role): Promise<MemberDto> {
    const target = await this.lockedTarget(userId);
    await this.check({
      kind: 'changeRole',
      actorRole: this.context.current.role,
      targetRole: target.role,
      newRole: role,
      owners: await this.memberships.countOwners(),
    });
    await this.memberships.changeRole(userId, role);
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
      actorRole: this.context.current.role,
      targetRole: target.role,
      owners: await this.memberships.countOwners(),
    });
    await this.memberships.remove(userId);
  }

  /** The caller leaves the organisation (ACC-02 still applies). */
  async leave(): Promise<void> {
    const { userId, role } = this.context.current;
    await this.memberships.lockOrganisation();
    await this.check({
      kind: 'leave',
      actorRole: role,
      owners: await this.memberships.countOwners(),
    });
    await this.memberships.remove(userId);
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
