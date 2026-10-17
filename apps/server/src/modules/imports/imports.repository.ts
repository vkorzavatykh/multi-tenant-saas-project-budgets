import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  importRowErrors,
  imports,
  sql,
  type Transaction,
  users,
} from '@project-budgets/db';
import type { Position } from '../../cursor.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import type { ImportDto, RowErrorDto } from './imports.dto.js';

export interface NewImport {
  id: string;
  source: string;
  fileName: string;
  fileSize: number;
  rowCount: number;
}

/** An import, and the position that pages after it (cursor.ts). */
export interface ImportRow {
  dto: ImportDto;
  position: string;
}

const columns = {
  id: imports.id,
  source: imports.source,
  fileName: imports.fileName,
  fileSize: imports.fileSize,
  rowCount: imports.rowCount,
  status: imports.status,
  uploaderId: imports.uploadedBy,
  uploaderName: users.name,
  rowsCreated: imports.rowsCreated,
  rowsUpdated: imports.rowsUpdated,
  rowsUnchanged: imports.rowsUnchanged,
  rowsRejected: imports.rowsRejected,
  error: imports.error,
  createdAt: imports.createdAt,
  startedAt: imports.startedAt,
  finishedAt: imports.finishedAt,
  // With PostgreSQL's microseconds, which a JavaScript Date would drop.
  position: sql<string>`to_char(${imports.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
};

function selectImports(tx: Transaction) {
  return tx.select(columns).from(imports).innerJoin(users, eq(users.id, imports.uploadedBy));
}

/** The current organisation's imports. RLS limits every query to it. */
@Injectable()
export class ImportsRepository {
  constructor(private readonly context: TenantContext) {}

  private get tx() {
    return this.context.current.transaction;
  }

  async create(input: NewImport): Promise<ImportRow> {
    const { organisationId, userId } = this.context.current;
    await this.tx.insert(imports).values({ ...input, organisationId, uploadedBy: userId });
    const created = await this.find(input.id);
    if (!created) {
      throw new Error('The import wasn’t created');
    }
    return created;
  }

  async find(id: string): Promise<ImportRow | undefined> {
    const [row] = await selectImports(this.tx).where(eq(imports.id, id));
    return row && toRow(row);
  }

  /** Newest first, `limit` of them after the position. */
  async list(limit: number, after?: Position): Promise<ImportRow[]> {
    const rows = await selectImports(this.tx)
      .where(
        and(
          after
            ? sql`(${imports.createdAt}, ${imports.id}) < (${after.key}::timestamptz, ${after.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(imports.createdAt), desc(imports.id))
      .limit(limit);
    return rows.map(toRow);
  }

  /** An import's rejected rows after a row number, in row order. */
  rowErrors(importId: string, after: number, limit: number): Promise<RowErrorDto[]> {
    return this.tx
      .select({
        rowNumber: importRowErrors.rowNumber,
        code: importRowErrors.code,
        message: importRowErrors.message,
        externalId: importRowErrors.externalId,
      })
      .from(importRowErrors)
      .where(and(eq(importRowErrors.importId, importId), gt(importRowErrors.rowNumber, after)))
      .orderBy(asc(importRowErrors.rowNumber))
      .limit(limit);
  }
}

function toRow(row: Awaited<ReturnType<typeof selectImports>>[number]): ImportRow {
  return {
    dto: {
      id: row.id,
      source: row.source,
      fileName: row.fileName,
      fileSize: row.fileSize,
      rowCount: row.rowCount,
      status: row.status,
      uploadedBy: { userId: row.uploaderId, name: row.uploaderName },
      rowsCreated: row.rowsCreated,
      rowsUpdated: row.rowsUpdated,
      rowsUnchanged: row.rowsUnchanged,
      rowsRejected: row.rowsRejected,
      error: row.error,
      createdAt: row.createdAt.toISOString(),
      startedAt: row.startedAt?.toISOString() ?? null,
      finishedAt: row.finishedAt?.toISOString() ?? null,
    },
    position: row.position,
  };
}
