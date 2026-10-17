import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsOptional, IsString, IsUUID, Matches } from 'class-validator';
import { RATE_PATTERN as RATE } from './rate-resolution.js';

// RATE-04 (isValidRate): positive, at most 2 decimals, and a decimal string (ADR-011).
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const rateMessage = {
  message: '$property must be a positive decimal string with at most 2 decimals, such as "85.00"',
};

export class RateDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  personId!: string;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: "Null: the person's default rate",
  })
  projectId!: string | null;

  @ApiProperty({ example: '85.00', description: 'Per hour, decimal string, 2 decimals' })
  rate!: string;

  @ApiProperty({ format: 'date', example: '2026-01-01' })
  effectiveFrom!: string;
}

export class CreateRateDto {
  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description: "A project, for a project rate; left out or null for the person's default rate",
  })
  @IsOptional()
  @IsUUID()
  projectId?: string | null;

  @ApiProperty({ example: '85.00' })
  @IsString()
  @Matches(RATE, rateMessage)
  rate!: string;

  @ApiProperty({ format: 'date', example: '2026-01-01' })
  @Matches(DATE, { message: '$property must be a date as YYYY-MM-DD' })
  @IsISO8601({ strict: true })
  effectiveFrom!: string;
}

/** A rate's value and start date. Its scope (default or project) stays: remove it and add another. */
export class UpdateRateDto {
  @ApiPropertyOptional({ example: '90.00' })
  @IsOptional()
  @IsString()
  @Matches(RATE, rateMessage)
  rate?: string;

  @ApiPropertyOptional({ format: 'date' })
  @IsOptional()
  @Matches(DATE, { message: '$property must be a date as YYYY-MM-DD' })
  @IsISO8601({ strict: true })
  effectiveFrom?: string;
}
