import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fakeApi, organisationOf, sessionOf } from '@/test/fake-api';
import { renderApp } from '@/test/render';

const olga = { id: 'u-olga', email: 'olga@example.test', name: 'Olga' };
const entry = (id: string, email: string) => ({
  id,
  actor: { userId: 'u-olga', name: 'Olga' },
  action: 'invitation.sent',
  entity: 'invitation',
  entityId: id,
  data: { email, role: 'member' },
  createdAt: '2026-10-17T10:00:00.000Z',
});

function setUp(role: 'owner' | 'admin' | 'member') {
  const organisation = organisationOf('org-1', 'Acme Studio', role);
  return fakeApi({
    'GET /api/auth/get-session': { body: sessionOf(olga) },
    'GET /api/orgs': { body: [organisation] },
    'GET /api/orgs/org-1': { body: organisation },
    'GET /api/orgs/org-1/people': { body: [] },
    'GET /api/orgs/org-1/projects': { body: [] },
    'GET /api/orgs/org-1/clients': { body: [] },
    'GET /api/orgs/org-1/dashboard': { body: { today: '2026-10-17', projects: [] } },
    'GET /api/orgs/org-1/audit-log': (_body, url) =>
      url.searchParams.get('cursor') === 'page-2'
        ? {
            body: {
              items: [{ ...entry('a-3', 'third@example.test'), actor: null }],
              nextCursor: null,
            },
          }
        : {
            body: {
              items: [entry('a-1', 'first@example.test'), entry('a-2', 'second@example.test')],
              nextCursor: 'page-2',
            },
          },
  });
}

describe('audit log', () => {
  it('AUD-03 an admin reads the log, newest first, a page at a time', async () => {
    const api = setUp('admin');
    const { user } = renderApp('/orgs/org-1/audit-log');

    expect(await screen.findByText('Invited first@example.test as member')).toBeInTheDocument();
    expect(screen.getByText('Invited second@example.test as member')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show more' }));

    expect(await screen.findByText('Invited third@example.test as member')).toBeInTheDocument();
    // A change no user made, such as a Stripe event (M2).
    expect(screen.getByText('System')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
    expect(api.requests.filter((r) => r.path.endsWith('/audit-log')).map((r) => r.search)).toEqual([
      '?limit=50',
      '?limit=50&cursor=page-2',
    ]);
  });

  it('ACC-01 a member gets no link, and the page says why instead of asking the API', async () => {
    const api = setUp('member');
    const { unmount } = renderApp('/orgs/org-1');

    await screen.findByRole('heading', { name: 'Acme Studio' });
    expect(screen.queryByRole('link', { name: 'Audit log' })).not.toBeInTheDocument();
    unmount();

    renderApp('/orgs/org-1/audit-log');
    expect(
      await screen.findByText('Only owners and admins can read the audit log.'),
    ).toBeInTheDocument();
    expect(api.requests.some((r) => r.path.endsWith('/audit-log'))).toBe(false);
  });

  it('owners and admins get the link', async () => {
    setUp('owner');
    renderApp('/orgs/org-1');

    expect(await screen.findByRole('link', { name: 'Audit log' })).toHaveAttribute(
      'href',
      '/orgs/org-1/audit-log',
    );
  });
});
