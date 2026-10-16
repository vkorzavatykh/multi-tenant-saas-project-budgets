import { Body, ConflictException, Get, Patch, Post } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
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
  CreateOrganisationDto,
  OrganisationDto,
  UpdateOrganisationDto,
} from './organisations.dto.js';
import { SlugTakenError } from './organisations.repository.js';
import { OrganisationsService } from './organisations.service.js';

/** The signed-in user's organisations, before one is chosen. */
@ApiTags('organisations')
@UserController('orgs')
export class MyOrganisationsController {
  constructor(private readonly organisations: OrganisationsService) {}

  @Post()
  @ApiOperation({ summary: 'Create an organisation; the creator becomes its owner' })
  @ApiCreatedResponse({ type: OrganisationDto })
  @ApiConflictResponse({ description: 'The slug is taken' })
  async create(@Body() body: CreateOrganisationDto): Promise<OrganisationDto> {
    try {
      return await this.organisations.create(body);
    } catch (error) {
      if (error instanceof SlugTakenError) {
        throw new ConflictException(error.message);
      }
      throw error;
    }
  }

  @Get()
  @ApiOperation({ summary: 'The organisations I belong to, with my role in each' })
  @ApiOkResponse({ type: [OrganisationDto] })
  listMine(): Promise<OrganisationDto[]> {
    return this.organisations.listMine();
  }
}

/** One organisation: switching to it, and its settings. */
@ApiTags('organisations')
@TenantController()
export class OrganisationController {
  constructor(private readonly organisations: OrganisationsService) {}

  @Get()
  @RequirePermission('view')
  @ApiOperation({ summary: 'An organisation I belong to, with my role (switching to it)' })
  @ApiOkResponse({ type: OrganisationDto })
  get(): Promise<OrganisationDto> {
    return this.organisations.current();
  }

  @Patch()
  @RequirePermission('editSettings')
  @ApiOperation({ summary: 'Change the settings: name, currency, time zone (owners only)' })
  @ApiOkResponse({ type: OrganisationDto })
  update(@Body() body: UpdateOrganisationDto): Promise<OrganisationDto> {
    return this.organisations.update(body);
  }
}
