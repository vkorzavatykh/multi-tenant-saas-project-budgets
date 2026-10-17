import { Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermission, TenantController } from '../tenancy/tenant.decorators.js';
import { AlertDto, AlertQueryDto } from './alerts.dto.js';
import { AlertsService } from './alerts.service.js';

@ApiTags('alerts')
@TenantController('alerts')
export class AlertsController {
  constructor(private readonly alerts: AlertsService) {}

  @Get()
  @RequirePermission('view')
  @ApiOperation({ summary: 'Budget alerts, newest first: the open ones unless asked otherwise' })
  @ApiOkResponse({ type: [AlertDto] })
  list(@Query() query: AlertQueryDto): Promise<AlertDto[]> {
    return this.alerts.list(query.status ?? 'open');
  }

  @Post(':alertId/acknowledge')
  @HttpCode(200)
  @RequirePermission('acknowledgeAlerts')
  @ApiOperation({ summary: 'Acknowledge an alert; it stays open (ALR-04)' })
  @ApiOkResponse({ type: AlertDto })
  acknowledge(
    // An ID that isn't a UUID can't name an alert: 404, like one that doesn't exist.
    @Param('alertId', new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND }))
    alertId: string,
  ): Promise<AlertDto> {
    return this.alerts.acknowledge(alertId);
  }
}
