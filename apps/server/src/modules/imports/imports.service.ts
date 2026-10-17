import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { decodeCursor, encodeCursor } from '../../cursor.js';
import { AuditLog } from '../audit/audit-log.js';
import { FileNotFoundError, FileStorage, importFileKey } from '../storage/file-storage.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { checkCsvFile, ImportFileError } from './csv-file.js';
import type { ImportDto, ImportPageDto, ImportQueryDto } from './imports.dto.js';
import { type ImportRow, ImportsRepository } from './imports.repository.js';

/** The part of an uploaded file the service needs (multer's file object). */
export interface UploadedCsv {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

// A text content type, as security.md §5 asks. The web app sends text/csv whatever the browser guessed.
const CSV_TYPES = new Set(['text/csv', 'text/plain']);
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const DEFAULT_PAGE_SIZE = 20;

/** Uploaded CSV files and their imports (ADR-013, ADR-014). */
@Injectable()
export class ImportsService {
  constructor(
    private readonly imports: ImportsRepository,
    private readonly storage: FileStorage,
    private readonly audit: AuditLog,
    private readonly tenant: TenantContext,
  ) {}

  /**
   * Checks the whole file (IMP-08), stores it under the organisation's prefix (TEN-06) and records the
   * import as queued. A file that can't be imported is refused here, before anything is stored.
   */
  async upload(source: string, file: UploadedCsv | undefined): Promise<ImportDto> {
    if (!file) {
      throw new BadRequestException(
        'file is required: a CSV file as a multipart field named "file"',
      );
    }
    if (!file.originalname.toLowerCase().endsWith('.csv') || !CSV_TYPES.has(file.mimetype)) {
      throw new UnsupportedMediaTypeException('Only .csv files with a text content type');
    }
    let rowCount: number;
    try {
      rowCount = await checkCsvFile(file.buffer);
    } catch (error) {
      if (error instanceof ImportFileError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
    const id = randomUUID();
    // Stored before the import row commits: if the transaction fails, the file is left unreferenced,
    // never the other way round.
    await this.storage.put(importFileKey(this.organisationId(), id), file.buffer);
    const created = await this.imports.create({
      id,
      source,
      fileName: file.originalname.slice(0, 255),
      fileSize: file.size,
      rowCount,
    });
    await this.audit.record({
      action: 'import.uploaded',
      entity: 'import',
      entityId: id,
      data: { fileName: created.dto.fileName, source, rowCount },
    });
    return created.dto;
  }

  async list(query: ImportQueryDto): Promise<ImportPageDto> {
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const after =
      query.cursor === undefined
        ? undefined
        : decodeCursor(
            query.cursor,
            (key) => TIMESTAMP.test(key) && !Number.isNaN(Date.parse(key)),
          );
    const rows = await this.imports.list(limit + 1, after);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map((row) => row.dto),
      nextCursor:
        rows.length > limit && last ? encodeCursor({ key: last.position, id: last.dto.id }) : null,
    };
  }

  async get(id: string): Promise<ImportDto> {
    return (await this.found(id)).dto;
  }

  /**
   * The uploaded file, only after its import is found under the tenant context (TEN-06): another
   * organisation's import isn't found, so its file is never opened.
   */
  async file(id: string): Promise<{ content: Readable; fileName: string }> {
    const found = await this.found(id);
    try {
      return {
        content: await this.storage.read(importFileKey(this.organisationId(), found.dto.id)),
        fileName: found.dto.fileName,
      };
    } catch (error) {
      if (error instanceof FileNotFoundError) {
        throw new NotFoundException('The file is no longer stored');
      }
      throw error;
    }
  }

  private async found(id: string): Promise<ImportRow> {
    const row = await this.imports.find(id);
    if (!row) {
      throw new NotFoundException();
    }
    return row;
  }

  private organisationId(): string {
    return this.tenant.current.organisationId;
  }
}
