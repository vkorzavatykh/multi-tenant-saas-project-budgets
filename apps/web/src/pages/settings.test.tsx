import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fakeApi, organisationOf, type Reply, sessionOf } from '@/test/fake-api';
import { renderApp } from '@/test/render';

const olga = { id: 'u-olga', email: 'olga@example.test', name: 'Olga' };

function setUp(role: 'owner' | 'admin' | 'member', patch?: Reply | ((body: unknown) => Reply)) {
  let organisation = organisationOf('org-1', 'Acme Studio', role);
  return fakeApi({
    'GET /api/auth/get-session': { body: sessionOf(olga) },
    'GET /api/orgs': () => ({ body: [organisation] }),
    'GET /api/orgs/org-1': () => ({ body: organisation }),
    'GET /api/orgs/org-1/dashboard': { body: { today: '2026-10-17', projects: [] } },
    'PATCH /api/orgs/org-1':
      patch ??
      ((body) => {
        organisation = { ...organisation, ...(body as object) };
        return { body: organisation };
      }),
  });
}

describe('organisation settings', () => {
  it('an owner renames the organisation and changes its time zone', async () => {
    const api = setUp('owner');
    const { user } = renderApp('/orgs/org-1/settings');

    const name = await screen.findByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'Acme Studio Ltd');
    await user.selectOptions(screen.getByLabelText('Time zone'), 'Europe/Lisbon');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));

    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    expect(api.sent('PATCH', '/api/orgs/org-1')).toEqual([
      { name: 'Acme Studio Ltd', currency: 'EUR', timeZone: 'Europe/Lisbon' },
    ]);
    // The switcher shows the new name.
    expect(await screen.findByRole('option', { name: 'Acme Studio Ltd' })).toBeInTheDocument();
    expect(screen.getByLabelText('Short name')).toBeDisabled();
  });

  it('explains that the currency is fixed once rates exist', async () => {
    setUp('owner', {
      status: 409,
      body: { message: 'The currency can’t change once the organisation has rates' },
    });
    const { user } = renderApp('/orgs/org-1/settings');

    await user.selectOptions(await screen.findByLabelText('Currency'), 'USD');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));

    expect(await screen.findByText('The currency can’t change any more')).toBeInTheDocument();
  });

  it('ACC-01 admins and members get no link and no form', async () => {
    for (const role of ['admin', 'member'] as const) {
      const api = setUp(role);
      const { unmount } = renderApp('/orgs/org-1/settings');

      expect(
        await screen.findByText('Only owners can change the organisation’s settings.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Save settings' })).not.toBeInTheDocument();
      expect(api.requests.some((r) => r.method === 'PATCH')).toBe(false);
      unmount();
    }
  });

  it('owners get the link', async () => {
    setUp('owner');
    renderApp('/orgs/org-1');

    expect(await screen.findByRole('link', { name: 'Settings' })).toHaveAttribute(
      'href',
      '/orgs/org-1/settings',
    );
  });
});
