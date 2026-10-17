import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { hours, money } from '@/lib/format';
import { fakeApi, organisationOf, type Reply, sessionOf } from '@/test/fake-api';
import { including, renderApp, shown } from '@/test/render';

const olga = { id: 'u-olga', email: 'olga@example.test', name: 'Olga' };
const project = {
  id: 'p-web',
  clientId: 'c-1',
  code: 'WEB-01',
  name: 'Website',
  budgetAmount: '10000.00',
  status: 'active',
};
const consumption = {
  projectId: 'p-web',
  today: '2026-03-29',
  budgetAmount: '10000.00',
  consumedAmount: '1600.00',
  remainingAmount: '8400.00',
  consumedPercent: '16',
  consumedHours: '20.00',
  unvaluedHours: '4.00',
  burnRatePerWeek: '125.00',
  runwayWeeks: '67.20',
  recalculating: false,
  weeks: [
    { weekStart: '2026-03-02', consumedAmount: '200.00', hours: '2.00' },
    { weekStart: '2026-03-16', consumedAmount: '300.00', hours: '3.00' },
  ],
};
const entry = (id: string, workDate: string) => ({
  id,
  workDate,
  personId: 'person-anna',
  personName: 'Anna',
  hours: '2.50',
  description: `Work ${id}`,
  rate: '85.00',
  valuedAmount: '212.50',
});

function setUp(
  role: 'owner' | 'member',
  extra: Record<string, Reply | ((body: unknown, url: URL) => Reply)> = {},
) {
  const organisation = organisationOf('org-1', 'Acme Studio', role);
  return fakeApi({
    'GET /api/auth/get-session': { body: sessionOf(olga) },
    'GET /api/orgs': { body: [organisation] },
    'GET /api/orgs/org-1': { body: organisation },
    'GET /api/orgs/org-1/clients': {
      body: [
        { id: 'c-1', name: 'Northwind' },
        { id: 'c-2', name: 'Globex' },
      ],
    },
    'GET /api/orgs/org-1/people': {
      body: [{ id: 'person-anna', email: 'anna@example.test', name: 'Anna' }],
    },
    'GET /api/orgs/org-1/projects/p-web': { body: project },
    'GET /api/orgs/org-1/projects/p-web/consumption': { body: consumption },
    'GET /api/orgs/org-1/projects/p-web/rates': {
      body: [
        {
          id: 'r-1',
          personId: 'person-anna',
          projectId: 'p-web',
          rate: '120.00',
          effectiveFrom: '2026-03-01',
        },
      ],
    },
    'GET /api/orgs/org-1/projects/p-web/entries': (_body, url) =>
      url.searchParams.get('cursor') === 'page-2'
        ? { body: { items: [entry('e-3', '2026-03-01')], nextCursor: null } }
        : {
            body: {
              items: [
                entry('e-1', '2026-03-05'),
                { ...entry('e-2', '2026-03-04'), rate: null, valuedAmount: null },
              ],
              nextCursor: 'page-2',
            },
          },
    ...extra,
  });
}

describe('project page', () => {
  it('shows the budget, consumption, burn rate, runway and unvalued hours', async () => {
    setUp('member');
    renderApp('/orgs/org-1/projects/p-web');

    const stats = within(await screen.findByRole('region', { name: 'Budget and consumption' }));
    expect(stats.getByText(shown(money('1600.00', 'EUR')))).toBeInTheDocument();
    expect(stats.getByText('16%')).toBeInTheDocument();
    expect(stats.getByText(shown(money('8400.00', 'EUR')))).toBeInTheDocument();
    expect(stats.getByText(shown(money('125.00', 'EUR')))).toBeInTheDocument();
    expect(stats.getByText('67.20 weeks')).toBeInTheDocument();
    expect(stats.getByText(including(`${hours('4.00')} without a rate`))).toBeInTheDocument();
    expect(screen.getByText('Northwind')).toBeInTheDocument();
  });

  it('RATE-03 while a rate change is applied, says the figures are the previous ones', async () => {
    setUp('member', {
      'GET /api/orgs/org-1/projects/p-web/consumption': {
        body: { ...consumption, recalculating: true },
      },
    });
    renderApp('/orgs/org-1/projects/p-web');

    expect(await screen.findByText(/Recalculating with changed rates/)).toBeInTheDocument();
  });

  it('charts consumption per week, with the empty week in between', async () => {
    setUp('member');
    renderApp('/orgs/org-1/projects/p-web');

    const table = within(await screen.findByRole('table', { name: 'Consumption per week' }));
    expect(table.getAllByRole('row')).toHaveLength(4);
    expect(table.getByText(shown(money('0.00', 'EUR')))).toBeInTheDocument();
  });

  it('lists the project rates with the people’s names', async () => {
    setUp('member');
    renderApp('/orgs/org-1/projects/p-web');

    const link = await screen.findByRole('link', { name: 'Anna' });
    expect(link).toHaveAttribute('href', '/orgs/org-1/people/person-anna');
    expect(
      within(link.closest('tr') as HTMLElement).getByText(shown(money('120.00', 'EUR'))),
    ).toBeInTheDocument();
  });

  it('pages through the entries; an unvalued one shows no rate (CALC-02)', async () => {
    const api = setUp('member');
    const { user } = renderApp('/orgs/org-1/projects/p-web');

    await screen.findByText('Work e-1');
    expect(
      within(screen.getByText('Work e-2').closest('tr') as HTMLElement).getByText('no rate'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show more' }));

    await screen.findByText('Work e-3');
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
    expect(api.requests.filter((r) => r.path.endsWith('/entries')).map((r) => r.search)).toEqual([
      '?limit=50',
      '?limit=50&cursor=page-2',
    ]);
  });

  it('ACC-01 a member sees no project settings', async () => {
    setUp('member');
    renderApp('/orgs/org-1/projects/p-web');
    await screen.findByText('Work e-1');
    expect(screen.queryByRole('heading', { name: 'Project settings' })).not.toBeInTheDocument();
  });

  it('a manager changes the budget and client, and archives the project', async () => {
    const api = setUp('owner', {
      'PATCH /api/orgs/org-1/projects/p-web': (body) => ({
        body: { ...project, ...(body as object) },
      }),
      'POST /api/orgs/org-1/projects/p-web/archive': { body: { ...project, status: 'archived' } },
    });
    const { user } = renderApp('/orgs/org-1/projects/p-web');

    const budget = await screen.findByLabelText('Budget (EUR)');
    await user.clear(budget);
    await user.type(budget, '12500.50');
    await user.selectOptions(screen.getByLabelText('Client'), 'Globex');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Saved.');
    await user.click(screen.getByRole('button', { name: 'Archive project' }));

    expect(api.sent('PATCH', '/api/orgs/org-1/projects/p-web')).toEqual([
      { clientId: 'c-2', code: 'WEB-01', name: 'Website', budgetAmount: '12500.50' },
    ]);
    expect(
      api.requests.some(
        (r) => r.method === 'POST' && r.path === '/api/orgs/org-1/projects/p-web/archive',
      ),
    ).toBe(true);
  });
});
