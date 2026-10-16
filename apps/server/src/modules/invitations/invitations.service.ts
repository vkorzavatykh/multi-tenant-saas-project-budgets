import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  GoneException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditLog } from '../audit/audit-log.js';
import { AUTH_SETTINGS, type AuthSettings } from '../auth/auth-settings.js';
import { EMAIL_SENDER, type EmailSender } from '../email/email-sender.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import {
  hashInvitationToken,
  INVITATION_LIFETIME_MS,
  invitationStatus,
  newInvitationToken,
} from './invitation-token.js';
import type {
  AcceptedInvitationDto,
  CreateInvitationDto,
  InvitationDto,
} from './invitations.dto.js';
import { type Invitation, InvitationsRepository } from './invitations.repository.js';

/** Names in a subject line stay on one line, whatever the user typed. */
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

function toDto(invitation: Invitation, now = new Date()): InvitationDto {
  return {
    id: invitation.id,
    email: invitation.email,
    role: invitation.role,
    status: invitationStatus(invitation, now),
    expiresAt: invitation.expiresAt.toISOString(),
    createdAt: invitation.createdAt.toISOString(),
  };
}

@Injectable()
export class InvitationsService {
  constructor(
    private readonly context: TenantContext,
    private readonly invitations: InvitationsRepository,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
    @Inject(AUTH_SETTINGS) private readonly settings: AuthSettings,
    private readonly audit: AuditLog,
  ) {}

  async listOpen(): Promise<InvitationDto[]> {
    return (await this.invitations.listOpen()).map((invitation) => toDto(invitation));
  }

  async create(input: CreateInvitationDto): Promise<InvitationDto> {
    // INV-04: no role the inviter couldn't assign directly (ACC-03: only owners grant the owner role).
    if (input.role === 'owner' && this.context.current.role !== 'owner') {
      throw new ForbiddenException('Only owners invite owners');
    }
    const email = input.email.trim().toLowerCase();
    if (await this.invitations.isMember(email)) {
      throw new ConflictException('This address already belongs to a member');
    }
    await this.invitations.revokeOpenFor(email);

    const { token, hash } = newInvitationToken();
    const invitation = await this.invitations.insert({
      id: randomUUID(),
      email,
      role: input.role,
      tokenHash: hash,
      expiresAt: new Date(Date.now() + INVITATION_LIFETIME_MS),
    });
    await this.audit.record({
      action: 'invitation.sent',
      entity: 'invitation',
      entityId: invitation.id,
      data: { email, role: input.role },
    });
    // Sent inside the request's transaction: if the email can't go out, neither the invitation nor its
    // audit entry is kept.
    await this.sendEmail(invitation, token);
    return toDto(invitation);
  }

  async revoke(id: string): Promise<void> {
    const invitation = await this.invitations.revoke(id);
    if (!invitation) {
      throw new NotFoundException();
    }
    if (invitation.acceptedAt) {
      throw new ConflictException('The invitation was already accepted');
    }
    await this.audit.record({
      action: 'invitation.revoked',
      entity: 'invitation',
      entityId: invitation.id,
      data: { email: invitation.email },
    });
  }

  /** Accepts an invitation addressed to the signed-in user (INV-01, INV-02). */
  async accept(token: string): Promise<AcceptedInvitationDto> {
    const found = await this.invitations.findByTokenHash(hashInvitationToken(token));
    if (!found) {
      // Unknown, or addressed to someone else: the two look the same (INV-02).
      throw new NotFoundException();
    }
    const invitation = await this.invitations.enterAndLock(found);
    if (!invitation || invitationStatus(invitation, new Date()) !== 'open') {
      throw new GoneException('The invitation was used, has expired or was revoked');
    }
    if (await this.invitations.isMemberAlready()) {
      throw new ConflictException('You are already a member of this organisation');
    }
    await this.invitations.accept(invitation);
    await this.audit.record({
      organisationId: invitation.organisationId,
      action: 'invitation.accepted',
      entity: 'invitation',
      entityId: invitation.id,
      data: { email: invitation.email, role: invitation.role },
    });
    return { organisationId: invitation.organisationId, role: invitation.role };
  }

  private async sendEmail(invitation: Invitation, token: string): Promise<void> {
    const names = await this.invitations.names();
    const link = new URL('/invitations/accept', this.settings.baseURL);
    link.searchParams.set('token', token);
    await this.email.send({
      to: invitation.email,
      subject: `${oneLine(names.inviter)} invited you to ${oneLine(names.organisation)} on Project Budgets`,
      text: [
        'Hello,',
        '',
        `${names.inviter} invited you to join ${names.organisation} on Project Budgets as ${invitation.role}.`,
        '',
        'Accept the invitation, after signing up or signing in with this email address:',
        '',
        link.toString(),
        '',
        `The invitation expires on ${invitation.expiresAt.toISOString().slice(0, 10)}. If you weren't`,
        'expecting it, you can ignore this email.',
      ].join('\n'),
    });
  }
}
