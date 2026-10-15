import { Controller, Get, Inject, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { isSchemaCurrent } from '@project-budgets/db';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import type { Pool } from 'pg';
import { DATABASE_POOL } from '../database/database.module.js';
import { HealthStatus, HealthUnavailable } from './health.dto.js';

@AllowAnonymous()
@ApiTags('health')
@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  /** The process is up. Says nothing about its dependencies. */
  @Get('live')
  @ApiOkResponse({ type: HealthStatus })
  live(): HealthStatus {
    return { status: 'ok' };
  }

  /** Ready for work: the database is reachable and has every migration this build ships. */
  @Get('ready')
  @ApiOkResponse({ type: HealthStatus })
  @ApiServiceUnavailableResponse({ type: HealthUnavailable })
  async ready(): Promise<HealthStatus> {
    let current: boolean;
    try {
      current = await isSchemaCurrent(this.pool);
    } catch (error) {
      this.logger.warn(
        `Database unreachable: ${error instanceof Error ? error.message : 'unknown'}`,
      );
      throw new ServiceUnavailableException({
        status: 'unavailable',
        reason: 'database unreachable',
      } satisfies HealthUnavailable);
    }
    if (!current) {
      throw new ServiceUnavailableException({
        status: 'unavailable',
        reason: 'migrations pending',
      } satisfies HealthUnavailable);
    }
    return { status: 'ok' };
  }
}
