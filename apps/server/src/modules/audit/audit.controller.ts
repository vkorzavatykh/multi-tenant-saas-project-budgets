import { Get, Query } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { and, auditLog, desc, eq, sql, users } from '@project-budgets/db';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { decodeCursor, encodeCursor } from '../../cursor.js';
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

  @ApiPropertyOptional({ description: 'The `nextCursor` of the previous page' })
  @IsOptional()
  @IsString()
  cursor?: string;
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

export class AuditPageDto {
  @ApiProperty({ type: [AuditEntryDto], description: 'Newest first' })
  items!: AuditEntryDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Pass as `cursor` for the next page; null on the last page',
  })
  nextCursor!: string | null;
}

// A cursor carries the timestamp with PostgreSQL's microseconds; a JavaScript Date keeps milliseconds,
// and a page could otherwise skip the entries in between.
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const isTimestamp = (key: string) => TIMESTAMP.test(key) && !Number.isNaN(Date.parse(key));

/** The organisation's audit log, newest first, a page at a time, for owners and admins (AUD-03). */
@ApiTags('audit')
@TenantController('audit-log')
export class AuditController {
  constructor(private readonly context: TenantContext) {}

  @Get()
  @RequirePermission('readAuditLog')
  @ApiOperation({ summary: 'The audit log, newest first, a page at a time' })
  @ApiOkResponse({ type: AuditPageDto })
  async list(@Query() query: AuditQueryDto): Promise<AuditPageDto> {
    const { transaction } = this.context.current;
    const limit = query.limit ?? 50;
    const after = query.cursor === undefined ? undefined : decodeCursor(query.cursor, isTimestamp);
    // RLS limits the rows to the current organisation; the query needs no filter of its own. One row
    // more than a page tells whether another page follows.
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
        position: sql<string>`to_char(${auditLog.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorUserId))
      .where(
        and(
          after
            ? sql`(${auditLog.createdAt}, ${auditLog.id}) < (${after.key}::timestamptz, ${after.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map((row) => ({
        id: row.id,
        actor: row.actorUserId ? { userId: row.actorUserId, name: row.actorName ?? '' } : null,
        action: row.action,
        entity: row.entity,
        entityId: row.entityId,
        data: row.data,
        createdAt: row.createdAt.toISOString(),
      })),
      nextCursor:
        rows.length > limit && last ? encodeCursor({ key: last.position, id: last.id }) : null,
    };
  }
}
