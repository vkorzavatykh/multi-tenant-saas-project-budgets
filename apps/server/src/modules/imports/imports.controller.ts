import {
  Body,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiProduces,
  ApiTags,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import { RequirePermission, TenantController } from '../tenancy/tenant.decorators.js';
import { MAX_FILE_BYTES } from './csv-file.js';
import {
  ImportDto,
  ImportPageDto,
  ImportQueryDto,
  RowErrorPageDto,
  RowErrorQueryDto,
  SOURCE,
  UploadImportDto,
} from './imports.dto.js';
import { ImportsService, type UploadedCsv } from './imports.service.js';

const id = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

@ApiTags('imports')
@TenantController('imports')
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  // Multer reads the body after the membership check, inside the request's transaction, and stops
  // at 10 MB with a 413 (IMP-08). The file stays in memory; it's at most 10 MB.
  @Post()
  @RequirePermission('uploadImports')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 2, parts: 3 },
    }),
  )
  @ApiOperation({ summary: 'Upload a CSV file to import (docs/domain.md §6)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['source', 'file'],
      properties: {
        source: { type: 'string', pattern: SOURCE.source },
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiCreatedResponse({ type: ImportDto })
  @ApiBadRequestResponse({
    description: 'Not UTF-8, not CSV, the wrong header, or over 100,000 rows',
  })
  @ApiPayloadTooLargeResponse({ description: 'Over 10 MB' })
  @ApiUnsupportedMediaTypeResponse({ description: 'Not a .csv file with a text content type' })
  upload(
    @Body() body: UploadImportDto,
    @UploadedFile() file: UploadedCsv | undefined,
  ): Promise<ImportDto> {
    return this.imports.upload(body.source, file);
  }

  @Get()
  @RequirePermission('view')
  @ApiOperation({ summary: 'The imports, newest first, a page at a time' })
  @ApiOkResponse({ type: ImportPageDto })
  list(@Query() query: ImportQueryDto): Promise<ImportPageDto> {
    return this.imports.list(query);
  }

  @Get(':importId')
  @RequirePermission('view')
  @ApiOkResponse({ type: ImportDto })
  get(@Param('importId', id) importId: string): Promise<ImportDto> {
    return this.imports.get(importId);
  }

  @Get(':importId/errors')
  @RequirePermission('view')
  @ApiOperation({ summary: 'The rows an import rejected, with their numbers and codes (IMP-04)' })
  @ApiOkResponse({ type: RowErrorPageDto })
  rowErrors(
    @Param('importId', id) importId: string,
    @Query() query: RowErrorQueryDto,
  ): Promise<RowErrorPageDto> {
    return this.imports.rowErrors(importId, query);
  }

  @Get(':importId/file')
  @RequirePermission('view')
  @ApiOperation({ summary: 'Download the uploaded file (TEN-06: only through the API)' })
  @ApiProduces('text/csv')
  async file(@Param('importId', id) importId: string): Promise<StreamableFile> {
    const { content, fileName } = await this.imports.file(importId);
    // The uploaded name only ever appears here, reduced to safe characters.
    const safeName = fileName.replace(/[^\w.-]+/g, '_');
    return new StreamableFile(content, {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="${safeName}"`,
    });
  }
}
