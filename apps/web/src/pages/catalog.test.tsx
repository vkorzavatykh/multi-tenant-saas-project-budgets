import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fakeApi, organisationOf, type Reply, sessionOf } from '@/test/fake-api';
import { renderApp } from '@/test/render';

const olga = { id: 'u-olga', email: 'olga@example.test', name: 'Olga' };
const anna = { id: 'person-anna', email: 'anna@example.test', name: 'Anna' };
const web = {
  id: 'p-web',
  clientId: 'c-1',
  code: 'WEB-01',
  name: 'Website',
  budgetAmount: '10000.00',
  status: 'active',
};
const defaultRate = {
  id: 'r-1',
  personId: anna.id,
  projectId: null,
  rate: '80.00',
  effectiveFrom: '2026-01-01',
};

/** The billing state with the plan's usage, as GET /billing answers. */
function billing(plan: 'free' | 'pro', activeProjects: number) {
  return {
    body: {
      plan,
      activeProjects,
      projectLimit: plan === 'free' ? 3 : null,
      configured: true,
      subscription: null,
      checkoutAvailable: plan === 'free',
      portalAvailable: false,
    },
  };
}

function setUp(
  role: 'owner' | 'admin' | 'member',
  extra: Record<string, Reply | ((body: unknown, url: URL) => Reply)> = {},
) {
  const organisation = organisationOf('org-1', 'Acme Studio', role);
  return fakeApi({
    'GET /api/auth/get-session': { body: sessionOf(olga) },
    'GET /api/orgs': { body: [organisation] },
    'GET /api/orgs/org-1': { body: organisation },
    'GET /api/orgs/org-1/clients': { body: [{ id: 'c-1', name: 'Northwind' }] },
    'GET /api/orgs/org-1/projects': { body: [web] },
    'GET /api/orgs/org-1/people': { body: [anna] },
    'GET /api/orgs/org-1/people/person-anna/rates': { body: [defaultRate] },
    'GET /api/orgs/org-1/billing': billing('free', 1),
    ...extra,
  });
}

describe('projects', () => {
  it('BIL-05 shows the free plan’s places, and when they are all in use says why nothing can be added', async () => {
    setUp('admin', { 'GET /api/orgs/org-1/billing': billing('free', 3) });
    const { unmount } = renderApp('/orgs/org-1/projects');

    expect(await screen.findByText(/Free plan: 3 of 3 active projects/)).toBeInTheDocument();
    expect(screen.getByText('The free plan’s projects are all in use')).toBeInTheDocument();
    expect(screen.getByText('An owner can upgrade in Settings.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create project' })).toBeDisabled();
    unmount();

    setUp('owner', { 'GET /api/orgs/org-1/billing': billing('free', 3) });
    renderApp('/orgs/org-1/projects');
    expect(await screen.findByRole('link', { name: 'Plan and billing' })).toHaveAttribute(
      'href',
      '/orgs/org-1/settings',
    );
  });

  it('says nothing about a limit on Pro, or while places are free', async () => {
    setUp('admin', { 'GET /api/orgs/org-1/billing': billing('pro', 12) });
    const { unmount } = renderApp('/orgs/org-1/projects');

    expect(await screen.findByRole('button', { name: 'Create project' })).toBeEnabled();
    expect(screen.queryByText(/Free plan/)).not.toBeInTheDocument();
    unmount();

    setUp('admin');
    renderApp('/orgs/org-1/projects');
    expect(await screen.findByText(/Free plan: 1 of 3 active projects/)).toBeInTheDocument();
    expect(screen.queryByText('The free plan’s projects are all in use')).not.toBeInTheDocument();
  });

  it('creates a project for a client and opens it; the code goes uppercase', async () => {
    const created = { ...web, id: 'p-new', code: 'APP-02', name: 'App', budgetAmount: '2500.00' };
    const api = setUp('admin', {
      'POST /api/orgs/org-1/projects': { status: 201, body: created },
      'GET /api/orgs/org-1/projects/p-new': { body: created },
      'GET /api/orgs/org-1/projects/p-new/consumption': {
        status: 500,
        body: { message: 'not needed here' },
      },
      'GET /api/orgs/org-1/projects/p-new/rates': { body: [] },
      'GET /api/orgs/org-1/projects/p-new/entries': { body: { items: [], nextCursor: null } },
    });
    const { user, location } = renderApp('/orgs/org-1/projects');

    await user.type(await screen.findByLabelText('Code'), 'app-02');
    await user.type(screen.getByLabelText('Name'), 'App');
    await user.type(screen.getByLabelText('Budget (EUR)'), '2500');
    await user.click(screen.getByRole('button', { name: 'Create project' }));

    await screen.findByRole('heading', { name: /APP-02 · App/ });
    expect(location()).toBe('/orgs/org-1/projects/p-new');
    expect(api.sent('POST', '/api/orgs/org-1/projects')).toEqual([
      { clientId: 'c-1', code: 'APP-02', name: 'App', budgetAmount: '2500' },
    ]);
  });

  it('filters by status through the URL', async () => {
    const api = setUp('member');
    const { user, location } = renderApp('/orgs/org-1/projects');

    await screen.findByRole('link', { name: 'WEB-01' });
    await user.click(screen.getByRole('button', { name: 'Archived' }));

    expect(location()).toBe('/orgs/org-1/projects?status=archived');
    expect(
      api.requests.filter((r) => r.path === '/api/orgs/org-1/projects').map((r) => r.search),
    ).toContain('?status=archived');
    expect(screen.queryByRole('heading', { name: 'New project' })).not.toBeInTheDocument();
  });
});

describe('clients', () => {
  it('adds and renames a client', async () => {
    const api = setUp('admin', {
      'POST /api/orgs/org-1/clients': { status: 201, body: { id: 'c-2', name: 'Globex' } },
      'PATCH /api/orgs/org-1/clients/c-1': { body: { id: 'c-1', name: 'Northwind Traders' } },
    });
    const { user } = renderApp('/orgs/org-1/clients');

    await user.type(await screen.findByLabelText('New client’s name'), 'Globex');
    await user.click(screen.getByRole('button', { name: 'Add client' }));
    await user.click(screen.getByRole('button', { name: 'Rename Northwind' }));
    const name = screen.getByLabelText('New name for Northwind');
    await user.clear(name);
    await user.type(name, 'Northwind Traders');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(api.sent('POST', '/api/orgs/org-1/clients')).toEqual([{ name: 'Globex' }]);
    expect(api.sent('PATCH', '/api/orgs/org-1/clients/c-1')).toEqual([
      { name: 'Northwind Traders' },
    ]);
  });
});

describe('people and rates', () => {
  it('adds a person', async () => {
    const api = setUp('owner', {
      'POST /api/orgs/org-1/people': {
        status: 201,
        body: { id: 'person-ben', email: 'ben@example.test', name: 'Ben' },
      },
    });
    const { user } = renderApp('/orgs/org-1/people');

    await user.type(await screen.findByLabelText('New person’s name'), 'Ben');
    await user.type(screen.getByLabelText('New person’s email'), 'ben@example.test');
    await user.click(screen.getByRole('button', { name: 'Add person' }));

    expect(api.sent('POST', '/api/orgs/org-1/people')).toEqual([
      { name: 'Ben', email: 'ben@example.test' },
    ]);
  });

  it('RATE-01 adds a default and a project rate, changes one and deletes one', async () => {
    const api = setUp('admin', {
      'POST /api/orgs/org-1/people/person-anna/rates': (body) => ({
        status: 201,
        body: { ...defaultRate, id: 'r-new', ...(body as object) },
      }),
      'PATCH /api/orgs/org-1/rates/r-1': (body) => ({
        body: { ...defaultRate, ...(body as object) },
      }),
      'DELETE /api/orgs/org-1/rates/r-1': { status: 204 },
    });
    const { user } = renderApp('/orgs/org-1/people/person-anna');

    await screen.findByRole('heading', { name: 'Anna' });
    await user.type(screen.getByLabelText('Rate (EUR)'), '85');
    await user.type(screen.getByLabelText('From'), '2026-04-01');
    await user.click(screen.getByRole('button', { name: 'Add rate' }));
    // The form empties once the rate is saved.
    await waitFor(() => {
      expect(screen.getByLabelText('Rate (EUR)')).toHaveValue('');
    });
    await user.selectOptions(screen.getByLabelText('Scope'), 'WEB-01 · Website');
    // user-event keeps its own idea of a field's text; after the form's reset it needs clearing.
    await user.clear(screen.getByLabelText('Rate (EUR)'));
    await user.type(screen.getByLabelText('Rate (EUR)'), '120.50');
    await user.clear(screen.getByLabelText('From'));
    await user.type(screen.getByLabelText('From'), '2026-05-01');
    await user.click(screen.getByRole('button', { name: 'Add rate' }));

    await user.click(screen.getByRole('button', { name: /^Change the Default rate/ }));
    const row = within(screen.getByLabelText('Rate').closest('tr') as HTMLElement);
    await user.clear(row.getByLabelText('Rate'));
    await user.type(row.getByLabelText('Rate'), '82.50');
    await user.click(row.getByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('button', { name: /^Delete the Default rate/ }));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Delete this rate?' })).getByRole('button', {
        name: 'Delete rate',
      }),
    );

    expect(api.sent('POST', '/api/orgs/org-1/people/person-anna/rates')).toEqual([
      { rate: '85', effectiveFrom: '2026-04-01', projectId: null },
      { rate: '120.50', effectiveFrom: '2026-05-01', projectId: 'p-web' },
    ]);
    expect(api.sent('PATCH', '/api/orgs/org-1/rates/r-1')).toEqual([
      { rate: '82.50', effectiveFrom: '2026-01-01' },
    ]);
    expect(
      api.requests.some((r) => r.method === 'DELETE' && r.path === '/api/orgs/org-1/rates/r-1'),
    ).toBe(true);
  });

  it('ACC-01 a member reads rates but can’t change them', async () => {
    setUp('member');
    renderApp('/orgs/org-1/people/person-anna');

    await screen.findByRole('heading', { name: 'Anna' });
    expect(await screen.findByText('Default')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add rate' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Change/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Details' })).not.toBeInTheDocument();
  });

  it('a person that doesn’t exist is not found', async () => {
    setUp('member');
    renderApp('/orgs/org-1/people/person-nobody');

    expect(await screen.findByRole('heading', { name: 'Person not found' })).toBeInTheDocument();
  });
});
