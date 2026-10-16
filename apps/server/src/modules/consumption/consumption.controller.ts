import { Get, HttpStatus, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermission, TenantController } from '../tenancy/tenant.decorators.js';
import {
  DashboardDto,
  EntryPageDto,
  EntryQueryDto,
  ProjectConsumptionDto,
} from './consumption.dto.js';
import { ConsumptionService } from './consumption.service.js';

// An ID that isn't a UUID can't name a record: 404, like any record that doesn't exist.
const id = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

@ApiTags('consumption')
@TenantController('dashboard')
export class DashboardController {
  constructor(private readonly consumption: ConsumptionService) {}

  @Get()
  @RequirePermission('view')
  @ApiOperation({
    summary: 'Active projects with consumed %, burn rate and runway (CALC-03, CALC-04)',
  })
  @ApiOkResponse({ type: DashboardDto })
  dashboard(): Promise<DashboardDto> {
    return this.consumption.dashboard();
  }
}

@ApiTags('consumption')
@TenantController('projects')
export class ProjectConsumptionController {
  constructor(private readonly consumption: ConsumptionService) {}

  @Get(':projectId/consumption')
  @RequirePermission('view')
  @ApiOperation({
    summary: "A project's budget, consumption, burn rate, runway and weekly consumption",
  })
  @ApiOkResponse({ type: ProjectConsumptionDto })
  project(@Param('projectId', id) projectId: string): Promise<ProjectConsumptionDto> {
    return this.consumption.project(projectId);
  }

  @Get(':projectId/entries')
  @RequirePermission('view')
  @ApiOperation({ summary: "A project's time entries, newest first, a page at a time" })
  @ApiOkResponse({ type: EntryPageDto })
  @ApiBadRequestResponse({ description: 'The cursor is not one this list returned' })
  entries(
    @Param('projectId', id) projectId: string,
    @Query() query: EntryQueryDto,
  ): Promise<EntryPageDto> {
    return this.consumption.entries(projectId, query);
  }
}
