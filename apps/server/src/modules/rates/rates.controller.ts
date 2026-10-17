import {
  Body,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { RequirePermission, TenantController } from '../tenancy/tenant.decorators.js';
import { CreateRateDto, RateDto, UpdateRateDto } from './rates.dto.js';
import { RatesService } from './rates.service.js';

const id = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

@ApiTags('rates')
@TenantController('people/:personId/rates')
export class PersonRatesController {
  constructor(private readonly rates: RatesService) {}

  @Get()
  @RequirePermission('view')
  @ApiOperation({ summary: "A person's default and project rates, newest first" })
  @ApiOkResponse({ type: [RateDto] })
  list(@Param('personId', id) personId: string): Promise<RateDto[]> {
    return this.rates.listForPerson(personId);
  }

  @Post()
  @RequirePermission('manageCatalog')
  @ApiOperation({ summary: 'Add a default or project rate from a date' })
  @ApiCreatedResponse({ type: RateDto })
  @ApiConflictResponse({
    description: 'A rate in this scope already starts on that date (RATE-01)',
  })
  create(@Param('personId', id) personId: string, @Body() body: CreateRateDto): Promise<RateDto> {
    return this.rates.create(personId, body);
  }
}

@ApiTags('rates')
@TenantController('projects/:projectId/rates')
export class ProjectRatesController {
  constructor(private readonly rates: RatesService) {}

  @Get()
  @RequirePermission('view')
  @ApiOperation({ summary: "The project's rates, which override the people's default rates there" })
  @ApiOkResponse({ type: [RateDto] })
  list(@Param('projectId', id) projectId: string): Promise<RateDto[]> {
    return this.rates.listForProject(projectId);
  }
}

@ApiTags('rates')
@TenantController('rates')
export class RatesController {
  constructor(private readonly rates: RatesService) {}

  @Patch(':rateId')
  @RequirePermission('manageCatalog')
  @ApiOperation({ summary: "Change a rate's value or start date" })
  @ApiOkResponse({ type: RateDto })
  @ApiConflictResponse({
    description: 'A rate in this scope already starts on that date (RATE-01)',
  })
  update(@Param('rateId', id) rateId: string, @Body() body: UpdateRateDto): Promise<RateDto> {
    return this.rates.update(rateId, body);
  }

  @Delete(':rateId')
  @HttpCode(204)
  @RequirePermission('manageCatalog')
  @ApiNoContentResponse()
  remove(@Param('rateId', id) rateId: string): Promise<void> {
    return this.rates.remove(rateId);
  }
}
