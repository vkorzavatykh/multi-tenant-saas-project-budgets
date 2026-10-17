import { Module } from '@nestjs/common';
import { ImportWorker } from './import.worker.js';
import { ImportsController } from './imports.controller.js';
import { ImportsRepository } from './imports.repository.js';
import { ImportsService } from './imports.service.js';

/** CSV uploads (docs/domain.md §6, ADR-013); the import itself runs in the worker (ImportWorkerModule). */
@Module({
  controllers: [ImportsController],
  providers: [ImportsRepository, ImportsService],
})
export class ImportsModule {}

/** The worker's side: works the import.process queue. */
@Module({
  providers: [ImportWorker],
})
export class ImportWorkerModule {}
