import type { PgBoss, Queue, QueuePolicy } from 'pg-boss';

/** What an `import.process` job carries (architecture §5): the tenant comes from the payload (TEN-05). */
export interface ImportJob {
  organisationId: string;
  importId: string;
}

/** What a `project.recalculate` job carries: the projects a rate change affects (RATE-03). */
export interface ProjectRecalculateJob {
  organisationId: string;
  projectIds: string[];
}

/**
 * What a `billing.stripe-event` job carries (architecture §7): the stored event and the Stripe customer it
 * names, from which the worker resolves the organisation (ADR-007).
 */
export interface StripeEventJob {
  eventId: string;
  customerId: string;
}

interface QueueDefinition {
  name: string;
  /** Set when the queue is created; changing it later needs a migration. */
  policy?: QueuePolicy;
  /** Applied on every start, so a change reaches an existing database. */
  options: Omit<Queue, 'name' | 'policy'>;
}

/** The queue names, with an optional prefix that keeps parallel test files apart (empty otherwise). */
export class JobQueues {
  readonly importProcess: string;
  readonly importDeadLetter: string;
  readonly projectRecalculate: string;
  readonly projectRecalculateDeadLetter: string;
  readonly stripeEvent: string;
  readonly stripeEventDeadLetter: string;

  constructor(prefix = '') {
    this.importProcess = `${prefix}import.process`;
    this.importDeadLetter = `${prefix}import.process.dead`;
    this.projectRecalculate = `${prefix}project.recalculate`;
    this.projectRecalculateDeadLetter = `${prefix}project.recalculate.dead`;
    this.stripeEvent = `${prefix}billing.stripe-event`;
    this.stripeEventDeadLetter = `${prefix}billing.stripe-event.dead`;
  }

  /** The queues and their policies, dead letter queues first (a queue's dead letter queue must exist). */
  definitions(): QueueDefinition[] {
    return [
      { name: this.importDeadLetter, options: {} },
      { name: this.projectRecalculateDeadLetter, options: {} },
      { name: this.stripeEventDeadLetter, options: {} },
      {
        name: this.importProcess,
        // One organisation's imports run one at a time and in upload order (IMP-06); other
        // organisations' imports aren't held up. The advisory lock in the handler also keeps imports
        // and recalculations apart, which a queue policy can't do (docs/spike.md §3).
        policy: 'key_strict_fifo',
        options: {
          retryLimit: 3,
          retryDelay: 5,
          retryBackoff: true,
          // A running job's worker refreshes its heartbeat; when the worker dies, the job is retried
          // once the heartbeat is this old and maintenance next runs (IMP-05).
          heartbeatSeconds: 30,
          // An upper bound for one attempt, live worker or not; 100,000 rows take well under it.
          expireInSeconds: 900,
          deadLetter: this.importDeadLetter,
        },
      },
      {
        name: this.projectRecalculate,
        // Order doesn't matter: a recalculation reads the rates as they are when it runs, and the
        // advisory lock keeps it apart from the organisation's imports and rate changes.
        options: {
          retryLimit: 3,
          retryDelay: 5,
          retryBackoff: true,
          heartbeatSeconds: 30,
          expireInSeconds: 900,
          deadLetter: this.projectRecalculateDeadLetter,
        },
      },
      {
        name: this.stripeEvent,
        // Order doesn't matter either: the handler fetches the subscription's current state from
        // Stripe under the organisation's billing lock (BIL-02). Retries cover Stripe being unreachable.
        options: {
          retryLimit: 5,
          retryDelay: 10,
          retryBackoff: true,
          heartbeatSeconds: 30,
          expireInSeconds: 300,
          deadLetter: this.stripeEventDeadLetter,
        },
      },
    ];
  }
}

/**
 * Creates the queues that don't exist yet and applies the current options to all of them, so a changed
 * retry or heartbeat setting reaches an existing database too. Rows in pgboss.queue only: no schema
 * change.
 */
export async function createQueues(boss: PgBoss, queues: JobQueues): Promise<void> {
  for (const { name, policy, options } of queues.definitions()) {
    await boss.createQueue(name, { ...options, policy });
    if (Object.keys(options).length > 0) {
      await boss.updateQueue(name, options);
    }
  }
}
