// `pnpm verify`: runs the CI workflow's steps on the workstation, in the workflow's order (ADR-020).
// The steps are read from .github/workflows/ci.yml, so the workflow is the only list of checks.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const WORKFLOW = new URL('../.github/workflows/ci.yml', import.meta.url);
const JOB = 'verify';

// Runner setup that the workstation already has (the runbook's prerequisites).
const SETUP_ONLY = new Set(['corepack enable pnpm']);

const steps = parse(readFileSync(WORKFLOW, 'utf8')).jobs?.[JOB]?.steps ?? [];
const commands = steps
  .map((step) => step.run?.trim())
  .filter((command) => command !== undefined && !SETUP_ONLY.has(command));

if (commands.length === 0) {
  console.error(`verify: no steps found in job "${JOB}" of ${WORKFLOW.pathname}`);
  process.exit(1);
}

// A step verify can't run would make it check less than CI does, so it fails instead of skipping.
const unknown = commands.filter((command) => !/^pnpm [\w:-]+( --[\w-]+)*$/.test(command));
if (unknown.length > 0) {
  console.error(`verify: can't run these CI steps locally: ${unknown.join('; ')}`);
  process.exit(1);
}

for (const command of commands) {
  console.log(`\n▶ ${command}`);
  const [executable, ...args] = command.split(' ');
  const { status } = spawnSync(executable, args, { stdio: 'inherit' });
  if (status !== 0) {
    console.error(`\n✖ ${command} failed`);
    process.exit(status ?? 1);
  }
}

console.log(`\n✔ verify: all ${commands.length} CI steps passed`);
