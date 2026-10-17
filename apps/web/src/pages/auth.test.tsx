import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fakeApi, organisationOf, sessionOf } from '@/test/fake-api';
import { renderApp } from '@/test/render';

const olga = { id: 'u-olga', email: 'olga@example.test', name: 'Olga' };

describe('signing in', () => {
  it('a signed-out visitor signs in and comes back to the page they opened', async () => {
    let signedIn = false;
    const api = fakeApi({
      'GET /api/auth/get-session': () => ({ body: signedIn ? sessionOf(olga) : null }),
      'POST /api/auth/sign-in/email': () => {
        signedIn = true;
        return { body: { redirect: false, token: 'token', user: sessionOf(olga).user } };
      },
      'GET /api/orgs': { body: [organisationOf('org-1', 'Acme Studio', 'owner')] },
      'GET /api/orgs/org-1': { body: organisationOf('org-1', 'Acme Studio', 'owner') },
    });
    const { user, location } = renderApp('/orgs/org-1');

    await screen.findByRole('heading', { name: 'Sign in' });
    expect(location()).toBe('/sign-in?next=%2Forgs%2Forg-1');

    await user.type(screen.getByLabelText('Email'), olga.email);
    await user.type(screen.getByLabelText('Password'), 'correct horse battery staple');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await screen.findByRole('heading', { name: 'Acme Studio' });
    expect(location()).toBe('/orgs/org-1');
    expect(api.sent('POST', '/api/auth/sign-in/email')).toEqual([
      { email: olga.email, password: 'correct horse battery staple' },
    ]);
  });

  it('an unconfirmed address is explained, and the link can be sent again', async () => {
    const api = fakeApi({
      'GET /api/auth/get-session': { body: null },
      'POST /api/auth/sign-in/email': {
        status: 403,
        body: { code: 'EMAIL_NOT_VERIFIED', message: 'Email not verified' },
      },
      'POST /api/auth/send-verification-email': { body: { status: true } },
    });
    const { user } = renderApp('/sign-in');

    await user.type(await screen.findByLabelText('Email'), olga.email);
    await user.type(screen.getByLabelText('Password'), 'correct horse battery staple');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await user.click(await screen.findByRole('button', { name: 'Send the link again' }));

    await screen.findByText(/We sent a new link/);
    expect(api.sent('POST', '/api/auth/send-verification-email')).toEqual([
      { email: olga.email, callbackURL: '/' },
    ]);
  });

  it('a wrong password shows the error', async () => {
    fakeApi({
      'GET /api/auth/get-session': { body: null },
      'POST /api/auth/sign-in/email': {
        status: 401,
        body: { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' },
      },
    });
    const { user, location } = renderApp('/sign-in');

    await user.type(await screen.findByLabelText('Email'), olga.email);
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Invalid email or password')).toBeInTheDocument();
    expect(location()).toBe('/sign-in');
  });
});

describe('signing up', () => {
  it('asks to confirm the address; the link returns to where the user was going', async () => {
    const api = fakeApi({
      'GET /api/auth/get-session': { body: null },
      'POST /api/auth/sign-up/email': { body: { token: null, user: sessionOf(olga).user } },
    });
    const { user, location } = renderApp('/sign-up?next=%2Finvitations%2Faccept%3Ftoken%3Dabc');

    await user.type(await screen.findByLabelText('Name'), 'Olga');
    await user.type(screen.getByLabelText('Email'), olga.email);
    await user.type(screen.getByLabelText('Password'), 'correct horse battery staple');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    await screen.findByRole('heading', { name: 'Check your email' });
    expect(screen.getByText(olga.email)).toBeInTheDocument();
    expect(location()).toBe(`/check-email?email=${encodeURIComponent(olga.email)}`);
    expect(api.sent('POST', '/api/auth/sign-up/email')).toEqual([
      {
        name: 'Olga',
        email: olga.email,
        password: 'correct horse battery staple',
        callbackURL: '/invitations/accept?token=abc',
      },
    ]);
  });
});

describe('signing out', () => {
  it('ends the session and goes to sign in', async () => {
    let signedIn = true;
    fakeApi({
      'GET /api/auth/get-session': () => ({ body: signedIn ? sessionOf(olga) : null }),
      'POST /api/auth/sign-out': () => {
        signedIn = false;
        return { body: { success: true } };
      },
      'GET /api/orgs': { body: [organisationOf('org-1', 'Acme Studio', 'owner')] },
      'GET /api/orgs/org-1': { body: organisationOf('org-1', 'Acme Studio', 'owner') },
    });
    const { user, location } = renderApp('/orgs/org-1');

    await user.click(await screen.findByRole('button', { name: 'Sign out' }));

    await screen.findByRole('heading', { name: 'Sign in' });
    await waitFor(() => {
      expect(location()).toBe('/sign-in');
    });
  });
});
