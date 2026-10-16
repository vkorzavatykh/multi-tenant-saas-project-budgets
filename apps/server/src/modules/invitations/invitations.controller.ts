import {
  Body,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiGoneResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  RequirePermission,
  TenantController,
  UserController,
} from '../tenancy/tenant.decorators.js';
import {
  AcceptedInvitationDto,
  AcceptInvitationDto,
  CreateInvitationDto,
  InvitationDto,
} from './invitations.dto.js';
import { InvitationsService } from './invitations.service.js';

@ApiTags('invitations')
@TenantController('invitations')
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Get()
  @RequirePermission('manageMembers')
  @ApiOperation({ summary: 'The open invitations' })
  @ApiOkResponse({ type: [InvitationDto] })
  list(): Promise<InvitationDto[]> {
    return this.invitations.listOpen();
  }

  @Post()
  @RequirePermission('manageMembers')
  @ApiOperation({ summary: 'Invite an email address; an open invitation to it is revoked' })
  @ApiCreatedResponse({ type: InvitationDto })
  @ApiConflictResponse({ description: 'The address already belongs to a member' })
  create(@Body() body: CreateInvitationDto): Promise<InvitationDto> {
    return this.invitations.create(body);
  }

  @Delete(':invitationId')
  @HttpCode(204)
  @RequirePermission('manageMembers')
  @ApiOperation({ summary: 'Revoke an invitation' })
  @ApiNoContentResponse()
  revoke(
    @Param('invitationId', new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND }))
    invitationId: string,
  ): Promise<void> {
    return this.invitations.revoke(invitationId);
  }
}

/** Accepting an invitation: the invitee isn't a member yet, so this is a user route. */
@ApiTags('invitations')
@UserController('invitations')
export class AcceptInvitationController {
  constructor(private readonly invitations: InvitationsService) {}

  @Post('accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Accept an invitation addressed to my verified email address' })
  @ApiOkResponse({ type: AcceptedInvitationDto })
  @ApiNotFoundResponse({ description: 'Unknown, or addressed to someone else' })
  @ApiGoneResponse({ description: 'Used, expired or revoked' })
  accept(@Body() body: AcceptInvitationDto): Promise<AcceptedInvitationDto> {
    return this.invitations.accept(body.token);
  }
}
