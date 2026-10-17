// The demo data (P5-03, runbook §3): two fictional organisations with users for every role, one user in
// both, clients, projects, people, rates with a change in the middle of a project, and about 2,000 time
// entries. Everything is synthetic (docs/security.md §1) and every address uses the reserved .test domain.
//
// Dates are counted in whole weeks back from an anchor, the Monday of the week the seed runs, so the demo
// always has recent entries and a burn rate. Shifting every date by whole weeks changes no total, which is
// why the totals asserted in seed.integration.test.ts hold whenever the seed runs.

import type { Role } from '../modules/tenancy/permissions.js';

export interface DemoUser {
  name: string;
  email: string;
}

export interface DemoPerson {
  key: string;
  name: string;
  email: string;
}

export interface DemoProject {
  code: string;
  name: string;
  client: string;
  budgetAmount: string;
  archived?: boolean;
}

export interface DemoRate {
  person: string;
  /** Absent: the person's default rate. */
  project?: string;
  rate: string;
  /** Starts on the Monday this many weeks before the anchor. */
  fromWeeksAgo: number;
}

/** A person working on a project for a stretch of weeks. */
export interface DemoAssignment {
  person: string;
  project: string;
  /** From this many weeks before the anchor … */
  fromWeeksAgo: number;
  /** … to this many (1 is the last full week before the anchor). */
  toWeeksAgo: number;
  /** The chance of an entry on a weekday. */
  chance: number;
  /** Hours per entry, in quarter hours. */
  minQuarters: number;
  maxQuarters: number;
}

export interface DemoOrganisation {
  name: string;
  slug: string;
  currency: string;
  timeZone: string;
  members: { user: string; role: Role }[];
  clients: string[];
  projects: DemoProject[];
  people: DemoPerson[];
  rates: DemoRate[];
  assignments: DemoAssignment[];
}

export const DEMO_USERS = {
  acmeOwner: { name: 'Alice Novak', email: 'alice.novak@acme-studio.test' },
  acmeAdmin: { name: 'Adam Reyes', email: 'adam.reyes@acme-studio.test' },
  acmeMember: { name: 'Amelia Stone', email: 'amelia.stone@acme-studio.test' },
  globexOwner: { name: 'Gary Brandt', email: 'gary.brandt@globex-digital.test' },
  globexAdmin: { name: 'Grace Lin', email: 'grace.lin@globex-digital.test' },
  globexMember: { name: 'George Hale', email: 'george.hale@globex-digital.test' },
  // A freelancer in both organisations: a member at Acme Studio, an admin at Globex Digital.
  shared: { name: 'Sam Rivera', email: 'sam.rivera@freelance.test' },
} as const satisfies Record<string, DemoUser>;

export const DEMO_ORGANISATIONS: DemoOrganisation[] = [
  {
    name: 'Acme Studio',
    slug: 'acme-studio',
    currency: 'EUR',
    timeZone: 'Europe/Warsaw',
    members: [
      { user: 'acmeOwner', role: 'owner' },
      { user: 'acmeAdmin', role: 'admin' },
      { user: 'acmeMember', role: 'member' },
      { user: 'shared', role: 'member' },
    ],
    clients: ['Bluefin Logistics', 'Harbor & Pine'],
    projects: [
      {
        code: 'WEB-01',
        name: 'Website relaunch',
        client: 'Bluefin Logistics',
        budgetAmount: '100000.00',
      },
      { code: 'APP-02', name: 'Customer app', client: 'Harbor & Pine', budgetAmount: '260000.00' },
      // Close to its budget: the 90% alert's case (ALR-01, M2).
      {
        code: 'BRAND-03',
        name: 'Brand refresh',
        client: 'Harbor & Pine',
        budgetAmount: '13600.00',
      },
      {
        code: 'OPS-04',
        name: 'Hosting migration',
        client: 'Bluefin Logistics',
        budgetAmount: '20000.00',
        archived: true,
      },
    ],
    people: [
      { key: 'anna', name: 'Anna Berg', email: 'anna.berg@acme-studio.test' },
      { key: 'ben', name: 'Ben Ortiz', email: 'ben.ortiz@acme-studio.test' },
      { key: 'chloe', name: 'Chloe Park', email: 'chloe.park@acme-studio.test' },
      { key: 'dev', name: 'Dev Mehta', email: 'dev.mehta@acme-studio.test' },
      { key: 'elena', name: 'Elena Rossi', email: 'elena.rossi@acme-studio.test' },
      { key: 'felix', name: 'Felix Wagner', email: 'felix.wagner@acme-studio.test' },
    ],
    rates: [
      // Anna's default rate rises in the middle of WEB-01 (RATE-01, RATE-02).
      { person: 'anna', rate: '85.00', fromWeeksAgo: 40 },
      { person: 'anna', rate: '95.00', fromWeeksAgo: 10 },
      { person: 'ben', rate: '70.00', fromWeeksAgo: 40 },
      { person: 'ben', project: 'APP-02', rate: '90.00', fromWeeksAgo: 40 },
      { person: 'chloe', rate: '80.00', fromWeeksAgo: 40 },
      // A project rate that starts part-way through: Dev's WEB-01 hours cost more from then on.
      { person: 'dev', rate: '100.00', fromWeeksAgo: 40 },
      { person: 'dev', project: 'WEB-01', rate: '110.00', fromWeeksAgo: 13 },
      { person: 'elena', rate: '75.00', fromWeeksAgo: 40 },
      { person: 'felix', rate: '65.00', fromWeeksAgo: 40 },
    ],
    assignments: [
      {
        person: 'anna',
        project: 'WEB-01',
        fromWeeksAgo: 26,
        toWeeksAgo: 1,
        chance: 0.9,
        minQuarters: 8,
        maxQuarters: 24,
      },
      {
        person: 'anna',
        project: 'BRAND-03',
        fromWeeksAgo: 10,
        toWeeksAgo: 1,
        chance: 0.6,
        minQuarters: 4,
        maxQuarters: 12,
      },
      {
        person: 'ben',
        project: 'APP-02',
        fromWeeksAgo: 30,
        toWeeksAgo: 1,
        chance: 0.95,
        minQuarters: 16,
        maxQuarters: 30,
      },
      {
        person: 'chloe',
        project: 'WEB-01',
        fromWeeksAgo: 26,
        toWeeksAgo: 1,
        chance: 0.7,
        minQuarters: 8,
        maxQuarters: 20,
      },
      {
        person: 'chloe',
        project: 'BRAND-03',
        fromWeeksAgo: 10,
        toWeeksAgo: 1,
        chance: 0.7,
        minQuarters: 4,
        maxQuarters: 16,
      },
      {
        person: 'dev',
        project: 'APP-02',
        fromWeeksAgo: 30,
        toWeeksAgo: 1,
        chance: 0.8,
        minQuarters: 12,
        maxQuarters: 24,
      },
      {
        person: 'dev',
        project: 'WEB-01',
        fromWeeksAgo: 20,
        toWeeksAgo: 1,
        chance: 0.5,
        minQuarters: 4,
        maxQuarters: 12,
      },
      {
        person: 'elena',
        project: 'OPS-04',
        fromWeeksAgo: 30,
        toWeeksAgo: 20,
        chance: 0.9,
        minQuarters: 12,
        maxQuarters: 24,
      },
      {
        person: 'elena',
        project: 'APP-02',
        fromWeeksAgo: 19,
        toWeeksAgo: 1,
        chance: 0.8,
        minQuarters: 8,
        maxQuarters: 20,
      },
      {
        person: 'felix',
        project: 'APP-02',
        fromWeeksAgo: 26,
        toWeeksAgo: 1,
        chance: 0.85,
        minQuarters: 8,
        maxQuarters: 24,
      },
    ],
  },
  {
    name: 'Globex Digital',
    slug: 'globex-digital',
    currency: 'USD',
    timeZone: 'America/New_York',
    members: [
      { user: 'globexOwner', role: 'owner' },
      { user: 'globexAdmin', role: 'admin' },
      { user: 'globexMember', role: 'member' },
      { user: 'shared', role: 'admin' },
    ],
    clients: ['Kestrel Labs', 'Larkspur Insurance'],
    projects: [
      { code: 'SHOP-10', name: 'Shop rebuild', client: 'Kestrel Labs', budgetAmount: '160000.00' },
      {
        code: 'DATA-11',
        name: 'Analytics dashboard',
        client: 'Larkspur Insurance',
        budgetAmount: '75000.00',
      },
      // Over budget: the remaining budget is negative and there's no runway (CALC-04).
      {
        code: 'SUP-12',
        name: 'Support retainer',
        client: 'Kestrel Labs',
        budgetAmount: '24000.00',
      },
    ],
    people: [
      { key: 'frank', name: 'Frank Moreau', email: 'frank.moreau@globex-digital.test' },
      { key: 'hana', name: 'Hana Sato', email: 'hana.sato@globex-digital.test' },
      { key: 'ivan', name: 'Ivan Petrov', email: 'ivan.petrov@globex-digital.test' },
      // No rate yet: her hours stay unvalued (CALC-02) and the project shows them.
      { key: 'ivy', name: 'Ivy Chen', email: 'ivy.chen@globex-digital.test' },
      { key: 'jonas', name: 'Jonas Weber', email: 'jonas.weber@globex-digital.test' },
    ],
    rates: [
      { person: 'frank', rate: '95.00', fromWeeksAgo: 40 },
      { person: 'hana', rate: '105.00', fromWeeksAgo: 40 },
      { person: 'hana', rate: '120.00', fromWeeksAgo: 8 },
      { person: 'ivan', rate: '90.00', fromWeeksAgo: 40 },
      { person: 'ivan', project: 'SUP-12', rate: '70.00', fromWeeksAgo: 40 },
      { person: 'jonas', rate: '85.00', fromWeeksAgo: 40 },
    ],
    assignments: [
      {
        person: 'frank',
        project: 'SHOP-10',
        fromWeeksAgo: 28,
        toWeeksAgo: 1,
        chance: 0.95,
        minQuarters: 16,
        maxQuarters: 28,
      },
      {
        person: 'hana',
        project: 'DATA-11',
        fromWeeksAgo: 24,
        toWeeksAgo: 1,
        chance: 0.9,
        minQuarters: 12,
        maxQuarters: 26,
      },
      {
        person: 'hana',
        project: 'SUP-12',
        fromWeeksAgo: 28,
        toWeeksAgo: 1,
        chance: 0.4,
        minQuarters: 4,
        maxQuarters: 8,
      },
      {
        person: 'ivan',
        project: 'SUP-12',
        fromWeeksAgo: 28,
        toWeeksAgo: 1,
        chance: 0.7,
        minQuarters: 6,
        maxQuarters: 16,
      },
      {
        person: 'ivan',
        project: 'SHOP-10',
        fromWeeksAgo: 15,
        toWeeksAgo: 1,
        chance: 0.6,
        minQuarters: 8,
        maxQuarters: 20,
      },
      {
        person: 'ivy',
        project: 'DATA-11',
        fromWeeksAgo: 12,
        toWeeksAgo: 1,
        chance: 0.7,
        minQuarters: 8,
        maxQuarters: 16,
      },
      {
        person: 'jonas',
        project: 'SHOP-10',
        fromWeeksAgo: 22,
        toWeeksAgo: 1,
        chance: 0.85,
        minQuarters: 12,
        maxQuarters: 28,
      },
    ],
  },
];

const DESCRIPTIONS = [
  'Planning and estimates',
  'Design review',
  'Implementation',
  'Code review',
  'Client call',
  'Testing and fixes',
  'Documentation',
  'Deployment',
];

export interface DemoEntry {
  person: string;
  project: string;
  workDate: string;
  hours: string;
  description: string;
  externalId: string;
}

/** Mulberry32: a small PRNG, so the same seed gives the same entries everywhere. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The Monday of the week `date` is in (UTC), as YYYY-MM-DD. */
export function mondayOf(date: Date): string {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

/** The date `weeksAgo` weeks and `weekday` days (0 is Monday) from the anchor Monday. */
export function dateFrom(anchor: string, weeksAgo: number, weekday = 0): string {
  const day = new Date(`${anchor}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 7 * weeksAgo + weekday);
  return day.toISOString().slice(0, 10);
}

/**
 * The organisation's time entries: on each weekday of an assignment, by chance, one entry, sometimes
 * split in two. The order of the draws is fixed, so the result depends only on the data and the anchor,
 * and the anchor only shifts the dates.
 */
export function demoEntries(organisation: DemoOrganisation, anchor: string): DemoEntry[] {
  const next = random(organisation.slug.length * 7919 + 2026);
  const entries: DemoEntry[] = [];
  for (const assignment of organisation.assignments) {
    for (let weeksAgo = assignment.fromWeeksAgo; weeksAgo >= assignment.toWeeksAgo; weeksAgo--) {
      for (let weekday = 0; weekday < 5; weekday++) {
        if (next() >= assignment.chance) {
          continue;
        }
        const span = assignment.maxQuarters - assignment.minQuarters + 1;
        const quarters = assignment.minQuarters + Math.floor(next() * span);
        // Half the longer days are logged as two entries.
        const parts =
          quarters >= 8 && next() < 0.5
            ? [Math.floor(quarters / 2), quarters - Math.floor(quarters / 2)]
            : [quarters];
        for (const part of parts) {
          entries.push({
            person: assignment.person,
            project: assignment.project,
            workDate: dateFrom(anchor, weeksAgo, weekday),
            hours: (part / 4).toFixed(2),
            description: DESCRIPTIONS[Math.floor(next() * DESCRIPTIONS.length)] ?? '',
            externalId: `${organisation.slug}-${String(entries.length + 1).padStart(5, '0')}`,
          });
        }
      }
    }
  }
  return entries;
}
