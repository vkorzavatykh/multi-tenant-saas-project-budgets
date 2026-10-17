import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';

/** The source label chosen at upload (docs/domain.md §6): lowercase letters, digits and hyphens. */
export const SOURCE = /^[a-z0-9][a-z0-9-]{0,39}$/;

export class UploadImportDto {
  @ApiProperty({
    pattern: SOURCE.source,
    example: 'toggl',
    description: 'Identifies the rows with their external IDs (IMP-01)',
  })
  @IsString()
  @Matches(SOURCE, {
    message: 'source must be lowercase letters, digits and hyphens, up to 40 characters',
  })
  source!: string;
}

export class ImportUploaderDto {
  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty()
  name!: string;
}

export class ImportDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'toggl' })
  source!: string;

  @ApiProperty({ description: 'As uploaded; for display only' })
  fileName!: string;

  @ApiProperty({ description: 'Bytes' })
  fileSize!: number;

  @ApiProperty({ description: 'Rows after the header' })
  rowCount!: number;

  @ApiProperty({ enum: ['queued', 'running', 'done', 'failed'] })
  status!: 'queued' | 'running' | 'done' | 'failed';

  @ApiProperty({ type: ImportUploaderDto })
  uploadedBy!: ImportUploaderDto;

  @ApiProperty({ type: Number, nullable: true, description: 'Set when done' })
  rowsCreated!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  rowsUpdated!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  rowsUnchanged!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  rowsRejected!: number | null;

  @ApiProperty({ type: String, nullable: true, description: 'Why the import failed' })
  error!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  startedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  finishedAt!: string | null;
}

export class ImportPageDto {
  @ApiProperty({ type: [ImportDto], description: 'Newest first' })
  items!: ImportDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Pass as `cursor` for the next page; null on the last page',
  })
  nextCursor!: string | null;
}

export class ImportQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ description: 'The `nextCursor` of the previous page' })
  @IsOptional()
  @IsString()
  cursor?: string;
}
