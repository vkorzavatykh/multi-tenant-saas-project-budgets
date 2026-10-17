import { Global, Module } from '@nestjs/common';
import { requiredEnv } from '../../config.js';
import { FileStorage, LocalFileStorage } from './file-storage.js';

/** File storage for the API and the worker (ADR-014). The S3 implementation arrives with AWS (M3). */
@Global()
@Module({
  providers: [
    {
      provide: FileStorage,
      useFactory: (): FileStorage => new LocalFileStorage(requiredEnv('FILE_STORAGE_DIR')),
    },
  ],
  exports: [FileStorage],
})
export class StorageModule {}
