import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

// Read models for the pages (architecture §9). Amounts are decimal strings (ADR-011), rounded half up to
// 2 decimals for display and percentages to whole numbers (CALC-01, domain §7); the stored values stay
// exact.

/** A project's budget and consumption (CALC-02 … CALC-04). */
export class ConsumptionDto {
  @ApiProperty({ example: '10000.00' })
  budgetAmount!: string;

  @ApiProperty({ example: '4250.00', description: 'Sum of the valued amounts (CALC-03)' })
  consumedAmount!: string;

  @ApiProperty({ example: '5750.00', description: 'Budget − consumed; negative when over budget' })
  remainingAmount!: string;

  @ApiProperty({ example: '43', description: 'Consumed ÷ budget, whole percent (CALC-03)' })
  consumedPercent!: string;

  @ApiProperty({ example: '52.50', description: 'All hours, valued or not' })
  consumedHours!: string;

  @ApiProperty({ example: '4.00', description: 'Hours with no rate, not in the amounts (CALC-02)' })
  unvaluedHours!: string;

  @ApiProperty({
    example: '850.00',
    description: 'Valued amount of the last 28 days, today included, ÷ 4 (CALC-04)',
  })
  burnRatePerWeek!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '6.76',
    description: 'Remaining ÷ burn rate in weeks; null unless both are greater than zero (CALC-04)',
  })
  runwayWeeks!: string | null;

  @ApiProperty({
    description:
      'A rate change is being applied: the figures are the previous valuation until it finishes (RATE-03)',
  })
  recalculating!: boolean;
}

export class DashboardProjectDto extends ConsumptionDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'WEB-01' })
  code!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ format: 'uuid' })
  clientId!: string;

  @ApiProperty()
  clientName!: string;
}

export class DashboardDto {
  @ApiProperty({ format: 'date', description: "Today in the organisation's time zone (CALC-04)" })
  today!: string;

  @ApiProperty({ type: [DashboardProjectDto], description: 'Active projects, by code' })
  projects!: DashboardProjectDto[];
}

export class WeekDto {
  @ApiProperty({ format: 'date', description: 'Monday' })
  weekStart!: string;

  @ApiProperty({ example: '850.00' })
  consumedAmount!: string;

  @ApiProperty({ example: '10.00' })
  hours!: string;
}

export class ProjectConsumptionDto extends ConsumptionDto {
  @ApiProperty({ format: 'uuid' })
  projectId!: string;

  @ApiProperty({ format: 'date', description: "Today in the organisation's time zone (CALC-04)" })
  today!: string;

  @ApiProperty({
    type: [WeekDto],
    description: 'Consumption per week that has entries, oldest first',
  })
  weeks!: WeekDto[];
}

export class EntryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'date' })
  workDate!: string;

  @ApiProperty({ format: 'uuid' })
  personId!: string;

  @ApiProperty()
  personName!: string;

  @ApiProperty({ example: '2.50' })
  hours!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '85.00',
    description: 'The rate the entry was valued with; null: unvalued (CALC-02)',
  })
  rate!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '212.50' })
  valuedAmount!: string | null;
}

export class EntryPageDto {
  @ApiProperty({ type: [EntryDto], description: 'Newest work date first' })
  items!: EntryDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Pass as `cursor` for the next page; null on the last page',
  })
  nextCursor!: string | null;
}

export class EntryQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 200, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({ description: 'The `nextCursor` of the previous page' })
  @IsOptional()
  @IsString()
  cursor?: string;
}
