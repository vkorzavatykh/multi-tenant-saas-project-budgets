import { Controller, Get, Inject, Logger, ServiceUnavailableException } from '@nestjs/common';
import { isSchemaCurrent } from '@project-budgets/db';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import type { Pool } from 'pg';
import { DATABASE_POOL } from '../database/database.module.js';

export interface HealthStatus {
  status: 'ok';
}

@AllowAnonymous()
@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  /** The process is up. Says nothing about its dependencies. */
  @Get('live')
  live(): HealthStatus {
    return { status: 'ok' };
  }

  /** Ready for work: the database is reachable and has every migration this build ships. */
  @Get('ready')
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
      });
    }
    if (!current) {
      throw new ServiceUnavailableException({
        status: 'unavailable',
        reason: 'migrations pending',
      });
    }
    return { status: 'ok' };
  }
}
