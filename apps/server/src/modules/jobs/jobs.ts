import type { PgBoss, Queue } from 'pg-boss';

/** What an `import.process` job carries (architecture §5): the tenant comes from the payload (TEN-05). */
export interface ImportJob {
  organisationId: string;
  importId: string;
}

/** The queue names, with an optional prefix that keeps parallel test files apart (empty otherwise). */
export class JobQueues {
  readonly importProcess: string;
  readonly importDeadLetter: string;

  constructor(prefix = '') {
    this.importProcess = `${prefix}import.process`;
    this.importDeadLetter = `${prefix}import.process.dead`;
  }

  /** The queues and their policies, dead letter queues first (a queue's dead letter queue must exist). */
  definitions(): (Queue & { name: string })[] {
    return [
      { name: this.importDeadLetter },
      {
        name: this.importProcess,
        // One organisation's imports run one at a time and in upload order (IMP-06); other
        // organisations' imports aren't held up. The advisory lock in the handler also keeps imports
        // and recalculations apart, which a queue policy can't do (docs/spike.md §3).
        policy: 'key_strict_fifo',
        retryLimit: 3,
        retryDelay: 5,
        retryBackoff: true,
        // A crashed worker's job is retried after this; a 100,000-row import takes well under it.
        expireInSeconds: 600,
        deadLetter: this.importDeadLetter,
      },
    ];
  }
}

/** Creates the queues if they don't exist yet: rows in pgboss.queue, no schema change. */
export async function createQueues(boss: PgBoss, queues: JobQueues): Promise<void> {
  for (const { name, ...options } of queues.definitions()) {
    await boss.createQueue(name, options);
  }
}
