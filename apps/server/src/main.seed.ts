// The one-off seed task: the demo organisations, their users and about 2,000 time entries (runbook §3).
// It runs as app_runtime, through the RLS policies, and can run again: what exists is left alone.
import { createDatabase } from '@project-budgets/db';
import { Pool } from 'pg';
import { requiredEnv } from './config.js';
import { createAuth } from './modules/auth/auth.js';
import { mondayOf } from './seed/demo-data.js';
import { seedDemo } from './seed/seed.js';

const password = requiredEnv('SEED_DEMO_PASSWORD');
if (password.length < 8) {
  throw new Error('SEED_DEMO_PASSWORD must have at least 8 characters, as sign-up requires');
}

const pool = new Pool({ connectionString: requiredEnv('DATABASE_URL') });
try {
  const auth = createAuth(
    createDatabase(pool),
    {
      secret: requiredEnv('BETTER_AUTH_SECRET'),
      baseURL: process.env.BETTER_AUTH_URL ?? 'http://localhost:3000',
      trustedOrigins: [],
    },
    // Seeded users are verified directly; nothing goes to their (fictional) inboxes.
    { send: () => Promise.resolve() },
  );
  const seeded = await seedDemo(pool, auth, { password, anchor: mondayOf(new Date()) });
  for (const organisation of seeded) {
    console.log(
      `${organisation.slug}: ${organisation.created ? 'created' : 'already there, left as it is'}`,
    );
  }
} finally {
  await pool.end();
}
