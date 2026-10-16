import { describe, expect, it } from 'vitest';
import {
  hashInvitationToken,
  INVITATION_LIFETIME_MS,
  invitationStatus,
  newInvitationToken,
} from './invitation-token.js';

const sent = new Date('2026-10-01T12:00:00Z');
const expiresAt = new Date(sent.getTime() + INVITATION_LIFETIME_MS);
const open = { expiresAt, acceptedAt: null, revokedAt: null };

describe('invitation tokens and status', () => {
  it('INV-01 an invitation expires seven days after it is sent', () => {
    expect(expiresAt.toISOString()).toBe('2026-10-08T12:00:00.000Z');
    expect(invitationStatus(open, new Date('2026-10-08T11:59:59Z'))).toBe('open');
    expect(invitationStatus(open, new Date('2026-10-08T12:00:00Z'))).toBe('expired');
  });

  it('INV-01 an invitation is single-use: once accepted it stays accepted', () => {
    const accepted = { ...open, acceptedAt: new Date('2026-10-02T09:00:00Z') };

    expect(invitationStatus(accepted, new Date('2026-10-03T00:00:00Z'))).toBe('accepted');
    expect(invitationStatus(accepted, new Date('2026-10-30T00:00:00Z'))).toBe('accepted');
  });

  it('a revoked invitation can’t be accepted', () => {
    const revoked = { ...open, revokedAt: new Date('2026-10-02T09:00:00Z') };

    expect(invitationStatus(revoked, new Date('2026-10-03T00:00:00Z'))).toBe('revoked');
  });

  it('INV-05 only a hash of the token is stored: the token can’t be read back from it', () => {
    const { token, hash } = newInvitationToken();

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(token);
    expect(hashInvitationToken(token)).toBe(hash);
    expect(newInvitationToken().token).not.toBe(token);
  });
});
