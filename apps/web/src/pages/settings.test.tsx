import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { leaveFor } from '@/lib/billing';
import { fakeApi, organisationOf, type Reply, sessionOf } from '@/test/fake-api';
import { renderApp } from '@/test/render';

// jsdom can't leave the page for Stripe: the test sees where the page would go.
vi.mock('@/lib/billing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/billing')>()),
  leaveFor: vi.fn(),
}));

const olga = { id: 'u-olga', email: 'olga@example.test', name: 'Olga' };

const FREE = {
  configured: true,
  subscription: null,
  checkoutAvailable: true,
  portalAvailable: false,
};

function setUp(
  role: 'owner' | 'admin' | 'member',
  patch?: Reply | ((body: unknown) => Reply),
  billing: Record<string, Reply | (() => Reply)> = {},
) {
  let organisation = organisationOf('org-1', 'Acme Studio', role);
  return fakeApi({
    'GET /api/orgs/org-1/billing': { body: FREE },
    ...billing,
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

describe('plan and billing', () => {
  it('BIL-07 an owner on the free plan goes to Stripe Checkout', async () => {
    const api = setUp('owner', undefined, {
      'POST /api/orgs/org-1/billing/checkout': {
        body: { url: 'https://checkout.stripe.com/c/pay/cs_test_1' },
      },
    });
    const { user } = renderApp('/orgs/org-1/settings');

    expect(
      await screen.findByText('No subscription: the organisation is on the free plan.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Manage billing' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Upgrade to Pro' }));

    await vi.waitFor(() => {
      expect(leaveFor).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_1');
    });
    expect(api.sent('POST', '/api/orgs/org-1/billing/checkout')).toHaveLength(1);
  });

  it('a subscriber manages the subscription in the billing portal, with no second checkout', async () => {
    setUp('owner', undefined, {
      'GET /api/orgs/org-1/billing': {
        body: {
          configured: true,
          subscription: {
            status: 'past_due',
            currentPeriodEnd: '2026-11-17T10:00:00.000Z',
            cancelAt: null,
          },
          checkoutAvailable: false,
          portalAvailable: true,
        },
      },
      'POST /api/orgs/org-1/billing/portal': {
        body: { url: 'https://billing.stripe.com/p/session/test_1' },
      },
    });
    const { user } = renderApp('/orgs/org-1/settings');

    expect(
      await screen.findByText(
        /The Pro subscription is payment overdue; the current period ends on/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Upgrade to Pro' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Manage billing' }));

    await vi.waitFor(() => {
      expect(leaveFor).toHaveBeenCalledWith('https://billing.stripe.com/p/session/test_1');
    });
  });

  it('says when a cancelled subscription ends', async () => {
    setUp('owner', undefined, {
      'GET /api/orgs/org-1/billing': {
        body: {
          configured: true,
          subscription: {
            status: 'active',
            currentPeriodEnd: '2026-11-17T10:00:00.000Z',
            cancelAt: '2026-11-17T10:00:00.000Z',
          },
          checkoutAvailable: false,
          portalAvailable: true,
        },
      },
    });
    renderApp('/orgs/org-1/settings');

    expect(
      await screen.findByText(/The Pro subscription is active; it was cancelled and ends on/),
    ).toBeInTheDocument();
  });

  it('back from checkout, says the subscription is being confirmed until it shows', async () => {
    let confirmed = false;
    setUp('owner', undefined, {
      'GET /api/orgs/org-1/billing': () => ({
        body: confirmed
          ? {
              configured: true,
              subscription: { status: 'active', currentPeriodEnd: null, cancelAt: null },
              checkoutAvailable: false,
              portalAvailable: true,
            }
          : { ...FREE, portalAvailable: true },
      }),
    });
    renderApp('/orgs/org-1/settings?checkout=done');

    expect(await screen.findByRole('status')).toHaveTextContent('Stripe is confirming the payment');
    confirmed = true;

    expect(
      await screen.findByText('The Pro subscription is active.', undefined, { timeout: 5_000 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows the API’s reason when Stripe can’t be opened', async () => {
    setUp('owner', undefined, {
      'POST /api/orgs/org-1/billing/checkout': {
        status: 409,
        body: {
          message: 'The organisation already has a subscription: manage it in the billing portal',
        },
      },
    });
    const { user } = renderApp('/orgs/org-1/settings');

    await user.click(await screen.findByRole('button', { name: 'Upgrade to Pro' }));

    expect(await screen.findByText('Stripe could not be opened')).toBeInTheDocument();
    expect(screen.getByText(/already has a subscription/)).toBeInTheDocument();
  });

  it('says billing is off when the server has no Stripe key', async () => {
    setUp('owner', undefined, {
      'GET /api/orgs/org-1/billing': { body: { ...FREE, configured: false } },
    });
    renderApp('/orgs/org-1/settings');

    expect(
      await screen.findByText('Billing is switched off on this server: it has no Stripe key.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Upgrade to Pro' })).not.toBeInTheDocument();
  });
});
