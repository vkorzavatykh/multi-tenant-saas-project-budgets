import setupDatabase from '@project-budgets/db/testing';
import type { TestProject } from 'vitest/node';
import { startMailpitServer } from './mailpit.js';

/**
 * One PostgreSQL container (migrated, with both roles; see @project-budgets/db) and one Mailpit per
 * integration run, started side by side.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const [stopDatabase, mail] = await Promise.all([setupDatabase(project), startMailpitServer()]);
  project.provide('mailpit', { smtpUrl: mail.smtpUrl, apiUrl: mail.apiUrl });
  return async () => {
    await mail.stop();
    await stopDatabase();
  };
}
