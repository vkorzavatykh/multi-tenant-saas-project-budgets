import { queryOptions } from '@tanstack/react-query';
import { api, unwrap } from './api';
import { organisationKey } from './catalog';

// Back from Stripe Checkout, the subscription shows once the worker has fetched it from Stripe after
// the webhook (BIL-02): until then the page polls.
const CONFIRMATION_POLL_MS = 2_000;

export function billingQuery(organisationId: string, awaitingConfirmation = false) {
  return queryOptions({
    queryKey: [...organisationKey(organisationId), 'billing'],
    refetchInterval: (query) =>
      awaitingConfirmation && !query.state.data?.subscription ? CONFIRMATION_POLL_MS : false,
    queryFn: () =>
      unwrap(
        api.GET('/api/orgs/{organisationId}/billing', { params: { path: { organisationId } } }),
      ),
  });
}

/** The Stripe-hosted page for checkout or the billing portal (owners only, BIL-07). */
export async function stripePage(
  organisationId: string,
  page: 'checkout' | 'portal',
): Promise<string> {
  const params = { params: { path: { organisationId } } };
  const { url } = await unwrap(
    page === 'checkout'
      ? api.POST('/api/orgs/{organisationId}/billing/checkout', params)
      : api.POST('/api/orgs/{organisationId}/billing/portal', params),
  );
  return url;
}

/** Leaves the app for a Stripe-hosted page; Stripe sends the browser back to the settings. */
export function leaveFor(url: string): void {
  window.location.assign(url);
}

const STATUS_LABELS: Record<string, string> = {
  active: 'active',
  past_due: 'payment overdue',
  unpaid: 'unpaid',
  incomplete: 'waiting for the first payment',
  incomplete_expired: 'expired before the first payment',
  trialing: 'in a trial',
  paused: 'paused',
  canceled: 'cancelled',
};

/** Stripe's subscription status in words. */
export function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status.replaceAll('_', ' ');
}
