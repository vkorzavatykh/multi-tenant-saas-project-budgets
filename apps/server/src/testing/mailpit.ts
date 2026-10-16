import { startContainer } from '@project-budgets/db/testing';
import { GenericContainer, Wait } from 'testcontainers';
import { inject } from 'vitest';

/** The same image as the mailpit service in docker-compose.yml. */
export const MAILPIT_IMAGE = 'axllent/mailpit:v1.31.4';

declare module 'vitest' {
  export interface ProvidedContext {
    /** The run's Mailpit (ADR-019), started once by the global setup. */
    mailpit: { smtpUrl: string; apiUrl: string };
  }
}

/** Starts Mailpit for the integration run (the global setup). */
export async function startMailpitServer(): Promise<{
  smtpUrl: string;
  apiUrl: string;
  stop: () => Promise<void>;
}> {
  const container = await startContainer(() =>
    new GenericContainer(MAILPIT_IMAGE)
      .withExposedPorts(1025, 8025)
      .withWaitStrategy(Wait.forHttp('/readyz', 8025))
      .withStartupTimeout(60_000)
      .start(),
  );
  const host = container.getHost();
  return {
    smtpUrl: `smtp://${host}:${String(container.getMappedPort(1025))}`,
    apiUrl: `http://${host}:${String(container.getMappedPort(8025))}/api/v1`,
    stop: async () => {
      await container.stop();
    },
  };
}

export interface Mailpit {
  /** SMTP, for the email sender. */
  smtpUrl: string;
  /** The text body of the newest message to this address, waiting for it to arrive. */
  waitForText(to: string): Promise<string>;
}

/**
 * The run's Mailpit: email goes out over real SMTP and is read back through its API. Tests share it,
 * so each one addresses its own recipients.
 */
export function mailpit(): Mailpit {
  const { smtpUrl, apiUrl } = inject('mailpit');
  return {
    smtpUrl,
    async waitForText(to) {
      for (let attempt = 0; attempt < 50; attempt++) {
        const search = await fetch(`${apiUrl}/search?query=${encodeURIComponent(`to:"${to}"`)}`);
        const { messages } = (await search.json()) as { messages: { ID: string }[] };
        const newest = messages[0];
        if (newest) {
          const message = await fetch(`${apiUrl}/message/${newest.ID}`);
          return ((await message.json()) as { Text: string }).Text;
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      throw new Error(`no email to ${to} arrived`);
    },
  };
}
