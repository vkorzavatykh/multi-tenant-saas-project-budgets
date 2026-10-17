import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { day, hours, money } from '@/lib/format';
import { fakeApi, organisationOf, sessionOf } from '@/test/fake-api';
import { including, renderApp, shown } from '@/test/render';

const olga = { id: 'u-olga', email: 'olga@example.test', name: 'Olga' };
const project = {
  id: 'p-web',
  code: 'WEB-01',
  name: 'Website',
  clientId: 'c-1',
  clientName: 'Northwind',
  budgetAmount: '10000.00',
  consumedAmount: '1600.00',
  remainingAmount: '8400.00',
  consumedPercent: '16',
  consumedHours: '20.00',
  unvaluedHours: '4.00',
  burnRatePerWeek: '125.00',
  runwayWeeks: '67.20',
  recalculating: false,
};

function setUp(role: 'owner' | 'member', projects: unknown[]) {
  const organisation = organisationOf('org-1', 'Acme Studio', role);
  fakeApi({
    'GET /api/auth/get-session': { body: sessionOf(olga) },
    'GET /api/orgs': { body: [organisation] },
    'GET /api/orgs/org-1': { body: organisation },
    'GET /api/orgs/org-1/dashboard': { body: { today: '2026-03-29', projects } },
  });
}

describe('dashboard', () => {
  it('CALC-03 CALC-04 shows each active project’s consumption, burn rate and runway as the API computed them', async () => {
    setUp('member', [
      project,
      {
        ...project,
        id: 'p-app',
        code: 'APP',
        name: 'App',
        unvaluedHours: '0.00',
        consumedPercent: '120',
        remainingAmount: '-200.00',
        runwayWeeks: null,
      },
    ]);
    renderApp('/orgs/org-1');

    const web = within(
      (await screen.findByRole('link', { name: 'WEB-01 · Website' })).closest('tr') as HTMLElement,
    );
    expect(web.getByText(shown(money('1600.00', 'EUR')))).toBeInTheDocument();
    expect(web.getByText('16%')).toBeInTheDocument();
    expect(web.getByText(shown(money('10000.00', 'EUR')))).toBeInTheDocument();
    expect(web.getByText(shown(money('125.00', 'EUR')))).toBeInTheDocument();
    expect(web.getByText('67.20 weeks')).toBeInTheDocument();
    // CALC-02: hours without a rate are pointed out, since they aren't in the amount.
    expect(web.getByText(including(`${hours('4.00')} without a rate`))).toBeInTheDocument();

    const app = within(
      screen.getByRole('link', { name: 'APP · App' }).closest('tr') as HTMLElement,
    );
    expect(app.getByText('120%')).toBeInTheDocument();
    expect(app.getByText('—')).toBeInTheDocument();
    expect(app.queryByText(/without a rate/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'WEB-01 · Website' })).toHaveAttribute(
      'href',
      '/orgs/org-1/projects/p-web',
    );
    // "Today" is the organisation's, as the API sends it (CALC-04).
    expect(screen.getByText(new RegExp(`to ${day('2026-03-29')}`))).toBeInTheDocument();
  });

  it('RATE-03 a project being recalculated says so', async () => {
    setUp('member', [{ ...project, recalculating: true }]);
    renderApp('/orgs/org-1');

    expect(await screen.findByText('Recalculating…')).toBeInTheDocument();
  });

  it('with no active projects, invites a manager to create one', async () => {
    setUp('owner', []);
    renderApp('/orgs/org-1');

    expect(await screen.findByRole('link', { name: 'Create one' })).toHaveAttribute(
      'href',
      '/orgs/org-1/projects',
    );
  });
});
