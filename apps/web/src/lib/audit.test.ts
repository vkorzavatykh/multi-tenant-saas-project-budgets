import { describe, expect, it } from 'vitest';
import { shown } from '@/test/render';
import type { Schemas } from './api';
import { type AuditNames, describeEntry } from './audit';
import { day, money } from './format';

const names: AuditNames = {
  person: (id) => ({ 'p-anna': 'Anna Berg' })[id],
  project: (id) => ({ 'pr-web': 'WEB-01' })[id],
  client: (id) => ({ 'c-1': 'Northwind', 'c-2': 'Globex' })[id],
};

function entry(action: string, data: Record<string, unknown>, entityId: string | null = null) {
  const value: Schemas['AuditEntryDto'] = {
    id: 'a-1',
    actor: { userId: 'u-1', name: 'Olga' },
    action,
    entity: action.split('.')[0] ?? '',
    entityId,
    data,
    createdAt: '2026-10-17T10:00:00.000Z',
  };
  return shown(describeEntry(value, names, 'EUR'));
}

const eur = (amount: string) => shown(money(amount, 'EUR'));

describe('describeEntry', () => {
  it('describes organisation and membership changes', () => {
    expect(entry('organisation.created', { name: 'Acme Studio' })).toBe(
      'Created the organisation “Acme Studio”',
    );
    expect(
      entry('organisation.updated', {
        name: { from: 'Acme', to: 'Acme Studio' },
        timeZone: { from: 'UTC', to: 'Europe/Warsaw' },
      }),
    ).toBe(
      'Changed the organisation’s name from “Acme” to “Acme Studio”; time zone from “UTC” to “Europe/Warsaw”',
    );
    expect(
      entry('membership.role_changed', { email: 'mira@example.test', from: 'member', to: 'admin' }),
    ).toBe('Changed mira@example.test’s role from member to admin');
    expect(entry('membership.removed', { email: 'mira@example.test', role: 'member' })).toBe(
      'Removed mira@example.test (member)',
    );
    expect(entry('membership.left', { role: 'admin' })).toBe('Left the organisation (was admin)');
    expect(entry('invitation.sent', { email: 'new@example.test', role: 'member' })).toBe(
      'Invited new@example.test as member',
    );
    expect(entry('invitation.accepted', { email: 'new@example.test', role: 'member' })).toBe(
      'new@example.test accepted the invitation as member',
    );
  });

  it('describes project changes with amounts and client names', () => {
    expect(
      entry('project.created', { code: 'WEB-01', name: 'Website', budgetAmount: '10000.00' }),
    ).toBe(`Created project WEB-01 “Website” with a budget of ${eur('10000.00')}`);
    expect(
      entry(
        'project.updated',
        {
          budgetAmount: { from: '10000.00', to: '15000.50' },
          clientId: { from: 'c-1', to: 'c-2' },
        },
        'pr-web',
      ),
    ).toBe(
      `Changed project WEB-01: client from Northwind to Globex; budget from ${eur('10000.00')} to ${eur('15000.50')}`,
    );
    expect(entry('project.archived', { code: 'WEB-01' })).toBe('Archived project WEB-01');
  });

  it('describes rate changes with the person, the scope and the dates', () => {
    expect(
      entry('rate.created', {
        personId: 'p-anna',
        projectId: null,
        rate: '85.00',
        effectiveFrom: '2026-01-01',
      }),
    ).toBe(
      shown(`Added Anna Berg’s default rate of ${money('85.00', 'EUR')} from ${day('2026-01-01')}`),
    );
    expect(
      entry('rate.updated', {
        personId: 'p-anna',
        projectId: 'pr-web',
        rate: { from: '85.00', to: '95.00' },
      }),
    ).toBe(`Changed Anna Berg’s rate on WEB-01: rate from ${eur('85.00')} to ${eur('95.00')}`);
    expect(
      entry('rate.deleted', {
        personId: 'p-gone',
        projectId: null,
        rate: '70.00',
        effectiveFrom: '2026-02-01',
      }),
    ).toBe(
      shown(`Deleted someone’s default rate of ${money('70.00', 'EUR')} from ${day('2026-02-01')}`),
    );
  });

  it('describes acknowledged alerts and uploads', () => {
    expect(entry('alert.acknowledged', { projectId: 'pr-web', threshold: 90 })).toBe(
      'Acknowledged the 90% budget alert on WEB-01',
    );
    expect(entry('import.uploaded', { fileName: 'sept.csv', rowCount: 120, source: 'toggl' })).toBe(
      'Uploaded sept.csv (120 rows, source toggl)',
    );
  });

  it('describes the subscription changes Stripe made', () => {
    const change = (data: Record<string, unknown>) =>
      entry('subscription.changed', {
        previousStatus: 'active',
        status: 'active',
        currentPeriodEnd: '2026-11-17T10:00:00.000Z',
        previousPeriodEnd: '2026-11-17T10:00:00.000Z',
        cancelAt: null,
        previousCancelAt: null,
        ...data,
      });

    expect(change({ previousStatus: null })).toBe('Stripe: the Pro subscription started, active');
    expect(change({ status: 'past_due' })).toBe(
      'Stripe: the subscription is now payment overdue (was active)',
    );
    expect(change({ cancelAt: '2026-11-17T10:00:00.000Z' })).toBe(
      shown(`Stripe: the subscription was cancelled; it ends on ${day('2026-11-17')}`),
    );
    expect(change({ previousCancelAt: '2026-11-17T10:00:00.000Z' })).toBe(
      'Stripe: the subscription’s cancellation was withdrawn',
    );
    expect(change({ currentPeriodEnd: '2026-12-17T10:00:00.000Z' })).toBe(
      shown(`Stripe: the subscription renewed; the period now ends on ${day('2026-12-17')}`),
    );
  });

  it('shows an action it doesn’t know by its name', () => {
    expect(entry('project.exported', {})).toBe('project.exported');
  });
});
