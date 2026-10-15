import { ApiProperty } from '@nestjs/swagger';

export class HealthStatus {
  @ApiProperty({ enum: ['ok'] })
  status!: 'ok';
}

export class HealthUnavailable {
  @ApiProperty({ enum: ['unavailable'] })
  status!: 'unavailable';

  @ApiProperty({ enum: ['database unreachable', 'migrations pending'] })
  reason!: 'database unreachable' | 'migrations pending';
}
