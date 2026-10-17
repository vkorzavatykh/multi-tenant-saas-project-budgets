import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fakeApi, organisationOf, type Reply, sessionOf } from '@/test/fake-api';
import { renderApp } from '@/test/render';

const me = { id: 'u-me', email: 'me@example.test', name: 'Me' };
const members = [
  {
    userId: 'u-olga',
    name: 'Olga',
    email: 'olga@example.test',
    role: 'owner',
    joinedAt: '2026-09-01T10:00:00.000Z',
  },
  {
    userId: 'u-me',
    name: 'Me',
    email: me.email,
    role: 'admin',
    joinedAt: '2026-09-02T10:00:00.000Z',
  },
  {
    userId: 'u-mira',
    name: 'Mira',
    email: 'mira@example.test',
    role: 'member',
    joinedAt: '2026-09-03T10:00:00.000Z',
  },
];
const invitation = {
  id: 'inv-1',
  email: 'new-hire@example.test',
  role: 'member',
  status: 'open',
  expiresAt: '2026-10-24T10:00:00.000Z',
  createdAt: '2026-10-17T10:00:00.000Z',
};

function setUp(
  role: 'owner' | 'admin' | 'member',
  extra: Record<string, Reply | ((body: unknown, url: URL) => Reply)> = {},
) {
  const organisation = organisationOf('org-1', 'Acme Studio', role);
  return fakeApi({
    'GET /api/auth/get-session': { body: sessionOf(me) },
    'GET /api/orgs': { body: [organisation] },
    'GET /api/orgs/org-1': { body: organisation },
    'GET /api/orgs/org-1/members': { body: members },
    'GET /api/orgs/org-1/invitations': { body: [invitation] },
    ...extra,
  });
}

const rowOf = (name: string) => {
  const row = screen.getByText(name).closest('tr');
  if (!row) {
    throw new Error(`No row for ${name}`);
  }
  return within(row);
};

describe('members', () => {
  it('ACC-01 a member sees who belongs, but nothing to change; they can leave', async () => {
    const api = setUp('member');
    renderApp('/orgs/org-1/members');

    await screen.findByText('Mira');
    expect(screen.queryAllByRole('combobox', { name: /^Role of/ })).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Invitations' })).not.toBeInTheDocument();
    expect(rowOf('Me').getByRole('button', { name: 'Leave' })).toBeInTheDocument();
    expect(api.sent('GET', '/api/orgs/org-1/invitations')).toEqual([]);
  });

  it('an admin changes a member’s role and removes them, but leaves owners alone', async () => {
    const api = setUp('admin', {
      'PATCH /api/orgs/org-1/members/u-mira': { body: { ...members[2], role: 'admin' } },
      'DELETE /api/orgs/org-1/members/u-mira': { status: 204 },
    });
    const { user } = renderApp('/orgs/org-1/members');

    await screen.findByText('Mira');
    const miraRole = rowOf('Mira').getByRole('combobox', { name: 'Role of Mira' });
    expect(
      within(miraRole)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['admin', 'member']);
    expect(rowOf('Olga').queryByRole('combobox')).not.toBeInTheDocument();
    expect(rowOf('Olga').queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();

    await user.selectOptions(miraRole, 'admin');
    await user.click(rowOf('Mira').getByRole('button', { name: 'Remove' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Remove Mira?' }));
    await user.click(dialog.getByRole('button', { name: 'Remove' }));

    expect(api.sent('PATCH', '/api/orgs/org-1/members/u-mira')).toEqual([{ role: 'admin' }]);
    expect(
      api.requests.some(
        (r) => r.method === 'DELETE' && r.path === '/api/orgs/org-1/members/u-mira',
      ),
    ).toBe(true);
  });

  it('only an owner can hand out the owner role', async () => {
    setUp('owner');
    renderApp('/orgs/org-1/members');

    await screen.findByText('Mira');
    const miraRole = rowOf('Mira').getByRole('combobox', { name: 'Role of Mira' });
    expect(
      within(miraRole)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['owner', 'admin', 'member']);
    expect(
      within(screen.getByLabelText('Role'))
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['member', 'admin', 'owner']);
  });

  it('shows the API’s reason when a change is refused', async () => {
    setUp('owner', {
      'PATCH /api/orgs/org-1/members/u-olga': {
        status: 409,
        body: { message: 'The organisation must keep at least one owner' },
      },
    });
    const { user } = renderApp('/orgs/org-1/members');

    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Role of Olga' }),
      'member',
    );

    expect(
      await screen.findByText('The organisation must keep at least one owner'),
    ).toBeInTheDocument();
  });

  it('leaving goes back to the start page', async () => {
    let left = false;
    const api = setUp('admin', {
      'GET /api/orgs': () => ({
        body: left ? [] : [organisationOf('org-1', 'Acme Studio', 'admin')],
      }),
      'DELETE /api/orgs/org-1/membership': () => {
        left = true;
        return { status: 204 };
      },
    });
    const { user, location } = renderApp('/orgs/org-1/members');

    await user.click(await screen.findByRole('button', { name: 'Leave' }));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Leave Acme Studio?' })).getByRole('button', {
        name: 'Leave',
      }),
    );

    await screen.findByRole('heading', { name: 'Create an organisation' });
    expect(location()).toBe('/orgs/new');
    expect(api.requests.filter((r) => r.path === '/api/orgs/org-1/membership')).toHaveLength(1);
  });
});

describe('confirmation', () => {
  it('cancelling, by button or by Escape, keeps the member and sends nothing', async () => {
    const api = setUp('owner');
    const { user } = renderApp('/orgs/org-1/members');

    await screen.findByText('Mira');
    await user.click(rowOf('Mira').getByRole('button', { name: 'Remove' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove Mira?' });
    expect(dialog).toHaveAccessibleDescription('They lose access to Acme Studio at once.');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(rowOf('Mira').getByRole('button', { name: 'Remove' }));
    // What the browser does on Escape: a cancel event on the dialog.
    screen.getByRole('dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    expect(api.requests.filter((r) => r.method === 'DELETE')).toEqual([]);
    expect(screen.getByText('Mira')).toBeInTheDocument();
  });
});

describe('invitations', () => {
  it('invites an address with a role and revokes an open invitation', async () => {
    const api = setUp('admin', {
      'POST /api/orgs/org-1/invitations': {
        status: 201,
        body: { ...invitation, id: 'inv-2', email: 'adam@example.test', role: 'admin' },
      },
      'DELETE /api/orgs/org-1/invitations/inv-1': { status: 204 },
    });
    const { user } = renderApp('/orgs/org-1/members');

    await screen.findByRole('heading', { name: 'Invitations' });
    await user.type(screen.getByLabelText('Email'), 'adam@example.test');
    await user.selectOptions(screen.getByLabelText('Role'), 'admin');
    await user.click(screen.getByRole('button', { name: 'Send invitation' }));
    await user.click(rowOf('new-hire@example.test').getByRole('button', { name: 'Revoke' }));

    expect(api.sent('POST', '/api/orgs/org-1/invitations')).toEqual([
      { email: 'adam@example.test', role: 'admin' },
    ]);
    expect(
      api.requests.some(
        (r) => r.method === 'DELETE' && r.path === '/api/orgs/org-1/invitations/inv-1',
      ),
    ).toBe(true);
    expect(screen.getByLabelText('Email')).toHaveValue('');
  });
});
