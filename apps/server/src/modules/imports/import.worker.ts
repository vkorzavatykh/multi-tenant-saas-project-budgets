import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import {
  type Database,
  eq,
  imports,
  lockOrganisation,
  setTenantContext,
  sql,
  type Transaction,
} from '@project-budgets/db';
import { fromDrizzle, type JobWithMetadata, PgBoss } from 'pg-boss';
import { DATABASE } from '../database/database.module.js';
import { type ImportJob, JobQueues } from '../jobs/jobs.js';
import { FileStorage, importFileKey } from '../storage/file-storage.js';
import { ImportFileError } from './csv-file.js';
import { runImport } from './import-processor.js';

/** What the uploader reads when an import fails for a reason other than its file. */
const FAILED =
  'The import could not be completed. Upload the file again; if it fails again, contact support.';

/**
 * Works `import.process` jobs (architecture §5). Each job runs in a transaction that sets the tenant from
 * the payload (TEN-05), takes the organisation's lock (IMP-06), runs the import and completes the job,
 * so the import and its job commit together (docs/spike.md §3).
 */
@Injectable()
export class ImportWorker implements OnApplicationBootstrap {
  private readonly logger = new Logger('ImportWorker');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly boss: PgBoss,
    private readonly queues: JobQueues,
    private readonly storage: FileStorage,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.boss.work(
      this.queues.importProcess,
      { includeMetadata: true, batchSize: 1, pollingIntervalSeconds: 1 },
      async ([job]: JobWithMetadata<ImportJob>[]) => {
        if (job) {
          await this.handle(job);
        }
      },
    );
  }

  async handle(job: JobWithMetadata<ImportJob>): Promise<void> {
    const { organisationId, importId } = job.data;
    const attempt = { id: job.id, retryCount: job.retryCount };
    const complete = (tx: Transaction, output: object) =>
      this.boss.complete(this.queues.importProcess, attempt, output, {
        db: fromDrizzle(tx, sql),
      });

    // Visible at once, so the history shows the import running while its transaction works.
    await this.inTenant(organisationId, (tx) =>
      tx
        .update(imports)
        .set({ status: 'running', startedAt: sql`coalesce(${imports.startedAt}, now())` })
        .where(eq(imports.id, importId)),
    );
    try {
      await this.inTenant(organisationId, async (tx) => {
        await lockOrganisation(tx, organisationId);
        const outcome = await runImport(tx, organisationId, importId, () =>
          this.storage.read(importFileKey(organisationId, importId)),
        );
        await complete(tx, outcome);
        this.logger.log(`Import ${importId} (${organisationId}): ${JSON.stringify(outcome)}`);
      });
    } catch (error) {
      const permanent = error instanceof ImportFileError;
      const lastAttempt = job.retryCount >= job.retryLimit;
      this.logger.warn(
        `Import ${importId} (${organisationId}), attempt ${String(job.retryCount + 1)}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      if (!permanent && !lastAttempt) {
        // pg-boss retries it; with key_strict_fifo the organisation's later imports wait for it.
        throw error;
      }
      // Recorded as failed and the job completed, so the organisation's later imports aren't held back
      // by a failed job (key_strict_fifo). Only if this fails too does the job fail and dead-letter.
      await this.inTenant(organisationId, async (tx) => {
        await tx
          .update(imports)
          .set({
            status: 'failed',
            error: permanent ? error.message : FAILED,
            finishedAt: new Date(),
          })
          .where(eq(imports.id, importId));
        await complete(tx, { status: 'failed' });
      });
    }
  }

  private inTenant<T>(organisationId: string, work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await setTenantContext(tx, { organisationId });
      return work(tx);
    });
  }
}
