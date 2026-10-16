import {
  Body,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { RequirePermission, TenantController } from '../tenancy/tenant.decorators.js';
import { ChangeRoleDto, MemberDto } from './memberships.dto.js';
import { MembershipsService } from './memberships.service.js';

// An ID that isn't a UUID can't be a member: 404, like any other user who isn't one.
const memberId = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

@ApiTags('members')
@TenantController('members')
export class MembersController {
  constructor(private readonly memberships: MembershipsService) {}

  @Get()
  @RequirePermission('view')
  @ApiOperation({ summary: 'The members and their roles' })
  @ApiOkResponse({ type: [MemberDto] })
  list(): Promise<MemberDto[]> {
    return this.memberships.list();
  }

  @Patch(':userId')
  @RequirePermission('manageMembers')
  @ApiOperation({ summary: "Change a member's role (only owners touch the owner role)" })
  @ApiOkResponse({ type: MemberDto })
  @ApiConflictResponse({ description: 'The last owner would be demoted' })
  changeRole(
    @Param('userId', memberId) userId: string,
    @Body() body: ChangeRoleDto,
  ): Promise<MemberDto> {
    return this.memberships.changeRole(userId, body.role);
  }

  @Delete(':userId')
  @HttpCode(204)
  @RequirePermission('manageMembers')
  @ApiOperation({ summary: 'Remove a member (only owners remove an owner)' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'The last owner would be removed' })
  remove(@Param('userId', memberId) userId: string): Promise<void> {
    return this.memberships.remove(userId);
  }
}

/** The caller's own membership. */
@ApiTags('members')
@TenantController('membership')
export class MyMembershipController {
  constructor(private readonly memberships: MembershipsService) {}

  @Delete()
  @HttpCode(204)
  @RequirePermission('view')
  @ApiOperation({ summary: 'Leave the organisation' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'The last owner would leave' })
  leave(): Promise<void> {
    return this.memberships.leave();
  }
}
