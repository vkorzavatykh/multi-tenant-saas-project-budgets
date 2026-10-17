import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { Link } from 'react-router';
import { ErrorAlert } from '@/components/page-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { api, type Organisation, unwrap } from '@/lib/api';
import { alertsQuery, organisationKey } from '@/lib/catalog';
import { hours } from '@/lib/format';
import { can } from '@/lib/organisations';

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

/** The open budget alerts of active projects (ALR-01 … ALR-04), on the dashboard. */
export function AlertList({ organisation }: { organisation: Organisation }) {
  const organisationId = organisation.id;
  const queryClient = useQueryClient();
  const alerts = useQuery(alertsQuery(organisationId));
  const acknowledge = useMutation({
    mutationFn: (alertId: string) =>
      unwrap(
        api.POST('/api/orgs/{organisationId}/alerts/{alertId}/acknowledge', {
          params: { path: { organisationId, alertId } },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: organisationKey(organisationId) }),
  });
  const open = alerts.data?.filter((alert) => !alert.projectArchived) ?? [];

  if (alerts.isError) {
    return <ErrorAlert title="The alerts could not be loaded" error={alerts.error} />;
  }
  if (open.length === 0) {
    return null;
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="flex items-center gap-2 text-lg">
            <TriangleAlert className="size-5 text-amber-500" aria-hidden="true" />
            Budget alerts
          </h2>
        </CardTitle>
        <CardDescription>
          Open until the consumption drops below the threshold again. Acknowledging shows the team
          someone has seen it.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {acknowledge.isError && (
          <ErrorAlert title="The alert could not be acknowledged" error={acknowledge.error} />
        )}
        <ul className="divide-y">
          {open.map((alert) => (
            <li key={alert.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
              <div className="min-w-64 flex-1">
                <Link
                  className="font-medium hover:underline"
                  to={`/orgs/${organisationId}/projects/${alert.projectId}`}
                >
                  {alert.projectCode} · {alert.projectName}
                </Link>{' '}
                reached {alert.threshold}% of its budget{' '}
                <span className="text-muted-foreground">
                  ({alert.consumedPercent}% now, since {when.format(new Date(alert.raisedAt))})
                </span>
                {alert.unvaluedHours !== '0.00' && (
                  <div className="text-muted-foreground">
                    May be understated: {hours(alert.unvaluedHours)} have no rate yet.
                  </div>
                )}
              </div>
              {alert.acknowledgedBy ? (
                <Badge variant="outline">Acknowledged by {alert.acknowledgedBy.name}</Badge>
              ) : (
                can(organisation, 'acknowledgeAlerts') && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={acknowledge.isPending}
                    onClick={() => {
                      acknowledge.mutate(alert.id);
                    }}
                  >
                    Acknowledge
                  </Button>
                )
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
