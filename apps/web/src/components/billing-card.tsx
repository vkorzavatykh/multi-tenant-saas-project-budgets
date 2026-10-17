import { useMutation, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { ErrorAlert } from '@/components/page-state';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import type { Organisation, Schemas } from '@/lib/api';
import { billingQuery, leaveFor, statusLabel, stripePage } from '@/lib/billing';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const date = (value: string) => dateFormat.format(new Date(value));

function subscriptionSentence(subscription: Schemas['SubscriptionDto']): string {
  const status = `The Pro subscription is ${statusLabel(subscription.status)}`;
  if (subscription.status === 'canceled' || subscription.status === 'incomplete_expired') {
    return `${status}.`;
  }
  if (subscription.cancelAt) {
    return `${status}; it was cancelled and ends on ${date(subscription.cancelAt)}.`;
  }
  if (subscription.currentPeriodEnd) {
    return `${status}; the current period ends on ${date(subscription.currentPeriodEnd)}.`;
  }
  return `${status}.`;
}

/** The subscription, with checkout and the billing portal, both hosted by Stripe (owners only, BIL-07). */
export function BillingCard({ organisation }: { organisation: Organisation }) {
  const [params] = useSearchParams();
  const returnedFromCheckout = params.get('checkout') === 'done';
  const billing = useQuery(billingQuery(organisation.id, returnedFromCheckout));
  const open = useMutation({
    mutationFn: (page: 'checkout' | 'portal') => stripePage(organisation.id, page),
    onSuccess: (url) => {
      leaveFor(url);
    },
  });
  const data = billing.data;
  const subscription = data?.subscription;

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>
          <h2 className="text-lg">Plan and billing</h2>
        </CardTitle>
        <CardDescription>
          Stripe in test mode: nobody is charged. Pay with the test card 4242 4242 4242 4242.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {billing.isPending && <Skeleton className="h-4 w-64" aria-label="Loading" />}
        {billing.isError && (
          <ErrorAlert title="Billing could not be loaded" error={billing.error} />
        )}
        {data && !data.configured && (
          <p className="text-sm text-muted-foreground">
            Billing is switched off on this server: it has no Stripe key.
          </p>
        )}
        {data?.configured && (
          <>
            <p className="text-sm">
              {subscription
                ? subscriptionSentence(subscription)
                : 'No subscription: the organisation is on the free plan.'}
            </p>
            {returnedFromCheckout && !subscription && (
              <p role="status" className="text-sm text-muted-foreground">
                Thank you. Stripe is confirming the payment; the subscription shows here in a
                moment.
              </p>
            )}
            {open.isError && <ErrorAlert title="Stripe could not be opened" error={open.error} />}
            <div className="flex flex-wrap gap-2">
              {data.checkoutAvailable && (
                <Button
                  onClick={() => {
                    open.mutate('checkout');
                  }}
                  disabled={open.isPending}
                >
                  Upgrade to Pro
                </Button>
              )}
              {data.portalAvailable && (
                <Button
                  variant="outline"
                  onClick={() => {
                    open.mutate('portal');
                  }}
                  disabled={open.isPending}
                >
                  Manage billing
                </Button>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
