import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import {
  type Database,
  inArray,
  lockOrganisation,
  projects,
  purgeDeletedRates,
  recalculateProject,
  setTenantContext,
  sql,
} from '@project-budgets/db';
import { fromDrizzle, type JobWithMetadata, PgBoss } from 'pg-boss';
import { DATABASE } from '../database/database.module.js';
import { JobQueues, type ProjectRecalculateJob } from '../jobs/jobs.js';

/**
 * Works `project.recalculate` jobs (RATE-03): in one transaction under the organisation's lock, each
 * project is revalued with the rates as they are now, which clears its "recalculating" mark (CALC-05);
 * deleted rates nothing refers to any more are removed; and the job is completed with those writes. The
 * tenant comes from the payload (TEN-05): another organisation's project isn't found and is skipped.
 * A job that keeps failing ends in the dead letter queue, and its projects stay marked.
 */
@Injectable()
export class RecalculateWorker implements OnApplicationBootstrap {
  private readonly logger = new Logger('RecalculateWorker');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly boss: PgBoss,
    private readonly queues: JobQueues,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.boss.work(
      this.queues.projectRecalculate,
      { includeMetadata: true, batchSize: 1, pollingIntervalSeconds: 1 },
      async ([job]: JobWithMetadata<ProjectRecalculateJob>[]) => {
        if (job) {
          await this.handle(job);
        }
      },
    );
  }

  async handle(job: JobWithMetadata<ProjectRecalculateJob>): Promise<void> {
    const { organisationId, projectIds } = job.data;
    await this.db.transaction(async (tx) => {
      await setTenantContext(tx, { organisationId });
      await lockOrganisation(tx, organisationId);
      const visible = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(inArray(projects.id, projectIds));
      for (const { id } of visible.sort((a, b) => a.id.localeCompare(b.id))) {
        await recalculateProject(tx, organisationId, id);
      }
      await purgeDeletedRates(tx);
      await this.boss.complete(
        this.queues.projectRecalculate,
        { id: job.id, retryCount: job.retryCount },
        { recalculated: visible.length },
        { db: fromDrizzle(tx, sql) },
      );
    });
    this.logger.log(`Recalculated ${String(projectIds.length)} project(s) of ${organisationId}`);
  }
}
