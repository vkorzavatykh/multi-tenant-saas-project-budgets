import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

export class AlertUserDto {
  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty()
  name!: string;
}

export class AlertDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  projectId!: string;

  @ApiProperty({ example: 'WEB-01' })
  projectCode!: string;

  @ApiProperty()
  projectName!: string;

  @ApiProperty({ description: 'The dashboard leaves archived projects, and so their alerts, out' })
  projectArchived!: boolean;

  @ApiProperty({ enum: [75, 90, 100], description: 'Percent of the budget' })
  threshold!: 75 | 90 | 100;

  @ApiProperty({ format: 'date-time' })
  raisedAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'Null: open' })
  resolvedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  acknowledgedAt!: string | null;

  @ApiProperty({ type: AlertUserDto, nullable: true })
  acknowledgedBy!: AlertUserDto | null;

  @ApiProperty({ example: '92', description: "The project's consumed % now, whole percent" })
  consumedPercent!: string;

  @ApiProperty({
    example: '4.00',
    description: 'Hours without a rate: above 0, the consumption may be understated (ALR-03)',
  })
  unvaluedHours!: string;
}

export class AlertQueryDto {
  @ApiPropertyOptional({ enum: ['open', 'resolved', 'all'], default: 'open' })
  @IsOptional()
  @IsIn(['open', 'resolved', 'all'])
  status?: 'open' | 'resolved' | 'all';
}
