import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { slugFrom } from '@/lib/forms';
import { rememberOrganisation } from '@/lib/organisations';
import { fakeApi, organisationOf, sessionOf } from '@/test/fake-api';
import { renderApp } from '@/test/render';

const olga = { id: 'u-olga', email: 'olga@example.test', name: 'Olga' };
const acme = organisationOf('org-acme', 'Acme Studio', 'owner');
const globex = organisationOf('org-globex', 'Globex', 'member');

describe('the start page', () => {
  it('asks a user without an organisation to create one, then opens it', async () => {
    let created = false;
    const api = fakeApi({
      'GET /api/auth/get-session': { body: sessionOf(olga) },
      'GET /api/orgs': () => ({ body: created ? [acme] : [] }),
      'POST /api/orgs': () => {
        created = true;
        return { status: 201, body: acme };
      },
      'GET /api/orgs/org-acme': { body: acme },
    });
    const { user, location } = renderApp('/');

    await screen.findByRole('heading', { name: 'Create an organisation' });
    await user.type(screen.getByLabelText('Name'), 'Acme Studio');
    expect(screen.getByLabelText('Short name')).toHaveValue('acme-studio');
    await user.selectOptions(screen.getByLabelText('Currency'), 'PLN');
    await user.selectOptions(screen.getByLabelText('Time zone'), 'Europe/Warsaw');
    await user.click(screen.getByRole('button', { name: 'Create organisation' }));

    await screen.findByRole('heading', { name: 'Acme Studio' });
    expect(location()).toBe('/orgs/org-acme');
    expect(api.sent('POST', '/api/orgs')).toEqual([
      { name: 'Acme Studio', slug: 'acme-studio', currency: 'PLN', timeZone: 'Europe/Warsaw' },
    ]);
  });

  it('opens the organisation used last in this browser', async () => {
    fakeApi({
      'GET /api/auth/get-session': { body: sessionOf(olga) },
      'GET /api/orgs': { body: [acme, globex] },
      'GET /api/orgs/org-globex': { body: globex },
    });
    rememberOrganisation('org-globex');
    const { location } = renderApp('/');

    await screen.findByRole('heading', { name: 'Globex' });
    expect(location()).toBe('/orgs/org-globex');
  });

  it('shows a taken short name as such', async () => {
    fakeApi({
      'GET /api/auth/get-session': { body: sessionOf(olga) },
      'GET /api/orgs': { body: [] },
      'POST /api/orgs': { status: 409, body: { message: 'The slug is taken' } },
    });
    const { user } = renderApp('/orgs/new');

    await user.type(await screen.findByLabelText('Name'), 'Acme Studio');
    await user.click(screen.getByRole('button', { name: 'Create organisation' }));

    expect(await screen.findByText('That address is taken')).toBeInTheDocument();
  });
});

describe('the organisation switcher', () => {
  it('switches to another organisation, and offers creating one', async () => {
    fakeApi({
      'GET /api/auth/get-session': { body: sessionOf(olga) },
      'GET /api/orgs': { body: [acme, globex] },
      'GET /api/orgs/org-acme': { body: acme },
      'GET /api/orgs/org-globex': { body: globex },
    });
    const { user, location } = renderApp('/orgs/org-acme');

    await screen.findByRole('heading', { name: 'Acme Studio' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Organisation' }), 'Globex');
    await screen.findByRole('heading', { name: 'Globex' });
    expect(location()).toBe('/orgs/org-globex');

    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Organisation' }),
      'New organisation…',
    );
    await screen.findByRole('heading', { name: 'Create an organisation' });
  });

  it('TEN-01 an organisation the user isn’t a member of is not found', async () => {
    fakeApi({
      'GET /api/auth/get-session': { body: sessionOf(olga) },
      'GET /api/orgs': { body: [acme] },
      'GET /api/orgs/org-other': { status: 404, body: { message: 'Not Found' } },
    });
    renderApp('/orgs/org-other');

    expect(
      await screen.findByRole('heading', { name: 'Organisation not found' }),
    ).toBeInTheDocument();
  });
});

describe('slugFrom', () => {
  it('makes a slug the API accepts', () => {
    expect(slugFrom('Acme Studio')).toBe('acme-studio');
    expect(slugFrom('  Ąćme — Studio & Co.  ')).toBe('acme-studio-co');
    expect(slugFrom('x'.repeat(60))).toHaveLength(50);
  });
});
