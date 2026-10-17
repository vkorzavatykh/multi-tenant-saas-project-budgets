import { Get, Query } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { auditLog, desc, eq, lt, users } from '@project-budgets/db';
import { Type } from 'class-transformer';
import { IsDateString, IsInt, IsOptional, Max, Min } from 'class-validator';
import { TenantContext } from '../tenancy/tenant-context.js';
import { RequirePermission, TenantController } from '../tenancy/tenant.decorators.js';

export class AuditQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 200, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Entries older than this, for the next page',
  })
  @IsOptional()
  @IsDateString()
  before?: string;
}

export class AuditActorDto {
  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty()
  name!: string;
}

export class AuditEntryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: AuditActorDto, nullable: true })
  actor!: AuditActorDto | null;

  @ApiProperty({ example: 'membership.role_changed' })
  action!: string;

  @ApiProperty()
  entity!: string;

  @ApiProperty({ type: String, nullable: true })
  entityId!: string | null;

  @ApiProperty({ type: 'object', additionalProperties: true })
  data!: Record<string, unknown>;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

/** The organisation's audit log, newest first, for owners and admins (AUD-03). */
@ApiTags('audit')
@TenantController('audit-log')
export class AuditController {
  constructor(private readonly context: TenantContext) {}

  @Get()
  @RequirePermission('readAuditLog')
  @ApiOperation({ summary: 'The audit log, newest first' })
  @ApiOkResponse({ type: [AuditEntryDto] })
  async list(@Query() query: AuditQueryDto): Promise<AuditEntryDto[]> {
    const { transaction } = this.context.current;
    // RLS limits the rows to the current organisation; the query needs no filter of its own.
    const rows = await transaction
      .select({
        id: auditLog.id,
        actorUserId: auditLog.actorUserId,
        actorName: users.name,
        action: auditLog.action,
        entity: auditLog.entity,
        entityId: auditLog.entityId,
        data: auditLog.data,
        createdAt: auditLog.createdAt,
      })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorUserId))
      .where(query.before ? lt(auditLog.createdAt, new Date(query.before)) : undefined)
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(query.limit ?? 50);
    return rows.map((row) => ({
      id: row.id,
      actor: row.actorUserId ? { userId: row.actorUserId, name: row.actorName ?? '' } : null,
      action: row.action,
      entity: row.entity,
      entityId: row.entityId,
      data: row.data,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}
