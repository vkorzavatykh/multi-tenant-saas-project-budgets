import type { Role } from '../tenancy/permissions.js';

/** A change to a membership, with what the rules need to know about the organisation at that moment. */
export type MembershipChange =
  | { kind: 'changeRole'; actorRole: Role; targetRole: Role; newRole: Role; owners: number }
  | { kind: 'remove'; actorRole: Role; targetRole: Role; owners: number }
  | { kind: 'leave'; actorRole: Role; owners: number };

/** `forbidden`: ACC-03. `lastOwner`: ACC-02. */
export type MembershipDecision = 'allowed' | 'forbidden' | 'lastOwner';

/**
 * The membership rules (docs/domain.md §5). The caller already has the permission to manage members
 * (ACC-01); this decides the rest:
 * - ACC-03: only owners grant or remove the owner role, or remove an owner.
 * - ACC-02: the last owner can't be demoted, removed or leave.
 */
export function decideMembershipChange(change: MembershipChange): MembershipDecision {
  switch (change.kind) {
    case 'changeRole': {
      const touchesOwner = change.targetRole === 'owner' || change.newRole === 'owner';
      if (touchesOwner && change.actorRole !== 'owner') {
        return 'forbidden';
      }
      const demotesOwner = change.targetRole === 'owner' && change.newRole !== 'owner';
      return demotesOwner && change.owners <= 1 ? 'lastOwner' : 'allowed';
    }
    case 'remove':
      if (change.targetRole === 'owner' && change.actorRole !== 'owner') {
        return 'forbidden';
      }
      return change.targetRole === 'owner' && change.owners <= 1 ? 'lastOwner' : 'allowed';
    case 'leave':
      return change.actorRole === 'owner' && change.owners <= 1 ? 'lastOwner' : 'allowed';
  }
}
