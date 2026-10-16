import { Module } from '@nestjs/common';
import { AuthSettingsModule } from '../auth/auth-settings.js';
import { EmailModule } from '../email/email.module.js';
import { AcceptInvitationController, InvitationsController } from './invitations.controller.js';
import { InvitationsRepository } from './invitations.repository.js';
import { InvitationsService } from './invitations.service.js';

@Module({
  imports: [AuthSettingsModule, EmailModule],
  controllers: [InvitationsController, AcceptInvitationController],
  providers: [InvitationsRepository, InvitationsService],
})
export class InvitationsModule {}
