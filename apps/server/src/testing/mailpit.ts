import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';

/** The same image as the mailpit service in docker-compose.yml. */
export const MAILPIT_IMAGE = 'axllent/mailpit:v1.31.4';

export interface Mailpit {
  /** SMTP, for the email sender. */
  smtpUrl: string;
  /** The text body of the newest message to this address, waiting for it to arrive. */
  waitForText(to: string): Promise<string>;
  stop(): Promise<void>;
}

/** Starts Mailpit (ADR-019) for a test: email goes out over real SMTP and is read back through its API. */
export async function startMailpit(): Promise<Mailpit> {
  const container: StartedTestContainer = await new GenericContainer(MAILPIT_IMAGE)
    .withExposedPorts(1025, 8025)
    .withWaitStrategy(Wait.forHttp('/readyz', 8025))
    .start();
  const host = container.getHost();
  const api = `http://${host}:${String(container.getMappedPort(8025))}/api/v1`;

  return {
    smtpUrl: `smtp://${host}:${String(container.getMappedPort(1025))}`,
    async waitForText(to) {
      for (let attempt = 0; attempt < 50; attempt++) {
        const search = await fetch(`${api}/search?query=${encodeURIComponent(`to:"${to}"`)}`);
        const { messages } = (await search.json()) as { messages: { ID: string }[] };
        const newest = messages[0];
        if (newest) {
          const message = await fetch(`${api}/message/${newest.ID}`);
          return ((await message.json()) as { Text: string }).Text;
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      throw new Error(`no email to ${to} arrived`);
    },
    async stop() {
      await container.stop();
    },
  };
}
