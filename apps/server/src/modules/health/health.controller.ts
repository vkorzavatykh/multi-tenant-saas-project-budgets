import { Controller, Get } from '@nestjs/common';

export interface HealthStatus {
  status: 'ok';
}

@Controller('health')
export class HealthController {
  /** The process is up. Says nothing about its dependencies. */
  @Get('live')
  live(): HealthStatus {
    return { status: 'ok' };
  }
}
