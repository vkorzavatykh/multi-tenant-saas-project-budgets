import { useQuery } from '@tanstack/react-query';
import { Link, useOutletContext } from 'react-router';
import { AlertList } from '@/components/alert-list';
import { ConsumptionBar } from '@/components/consumption-bar';
import { ErrorAlert, PageLoading } from '@/components/page-state';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { Organisation } from '@/lib/api';
import { dashboardQuery } from '@/lib/catalog';
import { day, hours, money } from '@/lib/format';
import { can } from '@/lib/organisations';

/** Active projects with consumed %, burn rate and runway (architecture §9, CALC-03, CALC-04). */
export function DashboardPage() {
  const organisation = useOutletContext<Organisation>();
  const dashboard = useQuery(dashboardQuery(organisation.id));
  const currency = organisation.currency;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>
            <h1 className="text-lg">{organisation.name}</h1>
          </CardTitle>
          <CardDescription>
            Active projects. Burn rate is the consumption of the last 28 days per week
            {dashboard.data && <> (to {day(dashboard.data.today)})</>}; runway is the weeks the
            remaining budget lasts at that pace.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {dashboard.isPending ? (
            <PageLoading />
          ) : dashboard.isError ? (
            <ErrorAlert title="The dashboard could not be loaded" error={dashboard.error} />
          ) : dashboard.data.projects.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No active projects.{' '}
              {can(organisation, 'manageCatalog') && (
                <Link
                  className="underline underline-offset-4"
                  to={`/orgs/${organisation.id}/projects`}
                >
                  Create one
                </Link>
              )}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Project</TableHead>
                  <TableHead className="w-48">Consumed</TableHead>
                  <TableHead className="text-right">Budget</TableHead>
                  <TableHead className="text-right">Burn rate / week</TableHead>
                  <TableHead className="text-right">Runway</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {dashboard.data.projects.map((project) => (
                  <TableRow key={project.id}>
                    <TableCell>
                      <Link
                        className="font-medium hover:underline"
                        to={`/orgs/${organisation.id}/projects/${project.id}`}
                      >
                        {project.code} · {project.name}
                      </Link>
                      <div className="text-muted-foreground">{project.clientName}</div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-baseline justify-between gap-2">
                        <span>{money(project.consumedAmount, currency)}</span>
                        <span className="text-muted-foreground">{project.consumedPercent}%</span>
                      </div>
                      <ConsumptionBar percent={project.consumedPercent} className="mt-1" />
                      {project.recalculating && (
                        <Badge variant="secondary" className="mt-1">
                          Recalculating…
                        </Badge>
                      )}
                      {project.unvaluedHours !== '0.00' && (
                        <Badge variant="outline" className="mt-1">
                          {hours(project.unvaluedHours)} without a rate
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {money(project.budgetAmount, currency)}
                    </TableCell>
                    <TableCell className="text-right">
                      {money(project.burnRatePerWeek, currency)}
                    </TableCell>
                    <TableCell className="text-right">
                      {project.runwayWeeks === null ? '—' : `${project.runwayWeeks} weeks`}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      <AlertList organisation={organisation} />
    </div>
  );
}
