import {
  Body,
  ConflictException,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { RequirePermission, TenantController } from '../tenancy/tenant.decorators.js';
import {
  ClientDto,
  CreatePersonDto,
  CreateProjectDto,
  PersonDto,
  ProjectDto,
  ProjectListQueryDto,
  SaveClientDto,
  UpdatePersonDto,
  UpdateProjectDto,
} from './catalog.dto.js';
import { CatalogRepository, DuplicateError } from './catalog.repository.js';
import { ProjectsService } from './projects.service.js';

// An ID that isn't a UUID can't name a record: 404, like any record that doesn't exist.
const id = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

function found<T>(row: T | undefined): T {
  if (row === undefined) {
    throw new NotFoundException();
  }
  return row;
}

@ApiTags('catalog')
@TenantController('clients')
export class ClientsController {
  constructor(private readonly catalog: CatalogRepository) {}

  @Get()
  @RequirePermission('view')
  @ApiOkResponse({ type: [ClientDto] })
  list(): Promise<ClientDto[]> {
    return this.catalog.listClients();
  }

  @Post()
  @RequirePermission('manageCatalog')
  @ApiCreatedResponse({ type: ClientDto })
  create(@Body() body: SaveClientDto): Promise<ClientDto> {
    return this.catalog.createClient(body.name);
  }

  @Patch(':clientId')
  @RequirePermission('manageCatalog')
  @ApiOkResponse({ type: ClientDto })
  async rename(
    @Param('clientId', id) clientId: string,
    @Body() body: SaveClientDto,
  ): Promise<ClientDto> {
    return found(await this.catalog.renameClient(clientId, body.name));
  }
}

@ApiTags('catalog')
@TenantController('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  @RequirePermission('view')
  @ApiOkResponse({ type: [ProjectDto] })
  list(@Query() query: ProjectListQueryDto): Promise<ProjectDto[]> {
    return this.projects.list(query.status);
  }

  @Post()
  @RequirePermission('manageCatalog')
  @ApiOperation({ summary: 'Create a project with a budget greater than zero (CALC-03)' })
  @ApiCreatedResponse({ type: ProjectDto })
  @ApiConflictResponse({ description: 'The code is taken in this organisation' })
  create(@Body() body: CreateProjectDto): Promise<ProjectDto> {
    return this.projects.create(body);
  }

  @Get(':projectId')
  @RequirePermission('view')
  @ApiOkResponse({ type: ProjectDto })
  get(@Param('projectId', id) projectId: string): Promise<ProjectDto> {
    return this.projects.get(projectId);
  }

  @Patch(':projectId')
  @RequirePermission('manageCatalog')
  @ApiOperation({ summary: 'Change the client, code, name or budget' })
  @ApiOkResponse({ type: ProjectDto })
  update(
    @Param('projectId', id) projectId: string,
    @Body() body: UpdateProjectDto,
  ): Promise<ProjectDto> {
    return this.projects.update(projectId, body);
  }

  @Post(':projectId/archive')
  @HttpCode(200)
  @RequirePermission('manageCatalog')
  @ApiOkResponse({ type: ProjectDto })
  archive(@Param('projectId', id) projectId: string): Promise<ProjectDto> {
    return this.projects.setStatus(projectId, 'archived');
  }

  @Post(':projectId/reactivate')
  @HttpCode(200)
  @RequirePermission('manageCatalog')
  @ApiOkResponse({ type: ProjectDto })
  reactivate(@Param('projectId', id) projectId: string): Promise<ProjectDto> {
    return this.projects.setStatus(projectId, 'active');
  }
}

@ApiTags('catalog')
@TenantController('people')
export class PeopleController {
  constructor(private readonly catalog: CatalogRepository) {}

  @Get()
  @RequirePermission('view')
  @ApiOkResponse({ type: [PersonDto] })
  list(): Promise<PersonDto[]> {
    return this.catalog.listPeople();
  }

  @Post()
  @RequirePermission('manageCatalog')
  @ApiCreatedResponse({ type: PersonDto })
  @ApiConflictResponse({ description: 'A person with this email exists' })
  async create(@Body() body: CreatePersonDto): Promise<PersonDto> {
    return conflicts(() => this.catalog.createPerson({ email: body.email, name: body.name }));
  }

  @Patch(':personId')
  @RequirePermission('manageCatalog')
  @ApiOkResponse({ type: PersonDto })
  @ApiConflictResponse({ description: 'A person with this email exists' })
  async update(
    @Param('personId', id) personId: string,
    @Body() body: UpdatePersonDto,
  ): Promise<PersonDto> {
    const changes = Object.fromEntries(
      (['email', 'name'] as const)
        .filter((field) => body[field] !== undefined)
        .map((field) => [field, body[field]]),
    );
    return found(await conflicts(() => this.catalog.updatePerson(personId, changes)));
  }
}

async function conflicts<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof DuplicateError) {
      throw new ConflictException(error.message);
    }
    throw error;
  }
}
