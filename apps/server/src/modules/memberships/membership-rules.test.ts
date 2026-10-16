import { describe, expect, it } from 'vitest';
import { decideMembershipChange } from './membership-rules.js';

describe('membership rules', () => {
  it('ACC-02 the last owner can’t be demoted, removed or leave', () => {
    expect(
      decideMembershipChange({
        kind: 'changeRole',
        actorRole: 'owner',
        targetRole: 'owner',
        newRole: 'admin',
        owners: 1,
      }),
    ).toBe('lastOwner');
    expect(
      decideMembershipChange({
        kind: 'remove',
        actorRole: 'owner',
        targetRole: 'owner',
        owners: 1,
      }),
    ).toBe('lastOwner');
    expect(decideMembershipChange({ kind: 'leave', actorRole: 'owner', owners: 1 })).toBe(
      'lastOwner',
    );
  });

  it('ACC-02 with another owner, an owner can be demoted, removed or leave', () => {
    expect(
      decideMembershipChange({
        kind: 'changeRole',
        actorRole: 'owner',
        targetRole: 'owner',
        newRole: 'member',
        owners: 2,
      }),
    ).toBe('allowed');
    expect(
      decideMembershipChange({
        kind: 'remove',
        actorRole: 'owner',
        targetRole: 'owner',
        owners: 2,
      }),
    ).toBe('allowed');
    expect(decideMembershipChange({ kind: 'leave', actorRole: 'owner', owners: 2 })).toBe(
      'allowed',
    );
  });

  it('ACC-03 only owners grant the owner role, demote an owner or remove one', () => {
    expect(
      decideMembershipChange({
        kind: 'changeRole',
        actorRole: 'admin',
        targetRole: 'member',
        newRole: 'owner',
        owners: 1,
      }),
    ).toBe('forbidden');
    expect(
      decideMembershipChange({
        kind: 'changeRole',
        actorRole: 'admin',
        targetRole: 'owner',
        newRole: 'admin',
        owners: 2,
      }),
    ).toBe('forbidden');
    expect(
      decideMembershipChange({
        kind: 'remove',
        actorRole: 'admin',
        targetRole: 'owner',
        owners: 2,
      }),
    ).toBe('forbidden');
    expect(
      decideMembershipChange({
        kind: 'changeRole',
        actorRole: 'owner',
        targetRole: 'admin',
        newRole: 'owner',
        owners: 1,
      }),
    ).toBe('allowed');
  });

  it('ACC-03 admins manage admins and members', () => {
    expect(
      decideMembershipChange({
        kind: 'changeRole',
        actorRole: 'admin',
        targetRole: 'member',
        newRole: 'admin',
        owners: 1,
      }),
    ).toBe('allowed');
    expect(
      decideMembershipChange({
        kind: 'changeRole',
        actorRole: 'admin',
        targetRole: 'admin',
        newRole: 'member',
        owners: 1,
      }),
    ).toBe('allowed');
    expect(
      decideMembershipChange({
        kind: 'remove',
        actorRole: 'admin',
        targetRole: 'admin',
        owners: 1,
      }),
    ).toBe('allowed');
  });

  it('anyone who isn’t the last owner can leave', () => {
    expect(decideMembershipChange({ kind: 'leave', actorRole: 'member', owners: 1 })).toBe(
      'allowed',
    );
    expect(decideMembershipChange({ kind: 'leave', actorRole: 'admin', owners: 1 })).toBe(
      'allowed',
    );
  });
});
