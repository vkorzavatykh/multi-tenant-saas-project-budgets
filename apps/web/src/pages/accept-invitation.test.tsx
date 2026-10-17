import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fakeApi, organisationOf, type Reply, sessionOf } from '@/test/fake-api';
import { renderApp } from '@/test/render';

const adam = { id: 'u-adam', email: 'adam@example.test', name: 'Adam' };
const path = '/invitations/accept?token=abc';

function signedIn(accept: Reply) {
  return fakeApi({
    'GET /api/auth/get-session': { body: sessionOf(adam) },
    'POST /api/invitations/accept': accept,
    'GET /api/orgs': { body: [organisationOf('org-9', 'Acme Studio', 'member')] },
    'GET /api/orgs/org-9': { body: organisationOf('org-9', 'Acme Studio', 'member') },
  });
}

describe('accepting an invitation', () => {
  it('INV-01 joins the organisation and opens it', async () => {
    const api = signedIn({ body: { organisationId: 'org-9', role: 'member' } });
    const { user, location } = renderApp(path);

    expect(await screen.findByText(adam.email)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Accept invitation' }));

    await screen.findByRole('heading', { name: 'Acme Studio' });
    expect(location()).toBe('/orgs/org-9');
    expect(api.sent('POST', '/api/invitations/accept')).toEqual([{ token: 'abc' }]);
  });

  it('INV-02 an invitation for another address explains which address is signed in', async () => {
    signedIn({ status: 404, body: { message: 'Not Found' } });
    const { user } = renderApp(path);

    await user.click(await screen.findByRole('button', { name: 'Accept invitation' }));

    expect(await screen.findByText(/addressed to another email address/)).toBeInTheDocument();
  });

  it('a used, expired or revoked invitation says so', async () => {
    signedIn({ status: 410, body: { message: 'Gone' } });
    const { user } = renderApp(path);

    await user.click(await screen.findByRole('button', { name: 'Accept invitation' }));

    expect(await screen.findByText(/used, has expired or was revoked/)).toBeInTheDocument();
  });

  it('a signed-out invitee signs in first and comes back to the invitation', async () => {
    fakeApi({ 'GET /api/auth/get-session': { body: null } });
    const { location } = renderApp(path);

    await screen.findByRole('heading', { name: 'Sign in' });
    expect(location()).toBe(`/sign-in?next=${encodeURIComponent(path)}`);
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute(
      'href',
      `/sign-up?next=${encodeURIComponent(path)}`,
    );
  });
});
