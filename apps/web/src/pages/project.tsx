import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, type SubmitEvent, useEffect, useRef } from 'react';
import { Link, useOutletContext, useParams } from 'react-router';
import { ConsumptionBar } from '@/components/consumption-bar';
import { ErrorAlert, PageLoading, PageMessage } from '@/components/page-state';
import { WeeklyChart } from '@/components/weekly-chart';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api, hasStatus, type Organisation, type Schemas, unwrap } from '@/lib/api';
import {
  clientsQuery,
  consumptionQuery,
  entriesQuery,
  organisationKey,
  peopleQuery,
  projectQuery,
  projectRatesQuery,
} from '@/lib/catalog';
import { day, hours, money } from '@/lib/format';
import { textOf } from '@/lib/forms';
import { can } from '@/lib/organisations';
import { AMOUNT, CODE } from '@/lib/patterns';

type Project = Schemas['ProjectDto'];

/** A project's budget, consumption, weekly chart, rates and entries (architecture §9). */
export function ProjectPage() {
  const organisation = useOutletContext<Organisation>();
  const { projectId = '' } = useParams();
  const project = useQuery(projectQuery(organisation.id, projectId));
  const clients = useQuery(clientsQuery(organisation.id));

  if (project.isPending) {
    return <PageLoading />;
  }
  if (project.isError) {
    return hasStatus(project.error, 404) ? (
      <PageMessage title="Project not found" />
    ) : (
      <ErrorAlert title="The project could not be loaded" error={project.error} />
    );
  }
  const client = clients.data?.find((candidate) => candidate.id === project.data.clientId);

  return (
    <div className="space-y-6">
      <div>
        <Link
          className="text-sm text-muted-foreground hover:underline"
          to={`/orgs/${organisation.id}/projects`}
        >
          ← Projects
        </Link>
        <h1 className="mt-1 flex flex-wrap items-center gap-2 text-xl font-semibold">
          {project.data.code} · {project.data.name}
          <Badge variant={project.data.status === 'active' ? 'secondary' : 'outline'}>
            {project.data.status}
          </Badge>
        </h1>
        {client && <p className="text-sm text-muted-foreground">{client.name}</p>}
      </div>
      <Consumption organisation={organisation} projectId={projectId} />
      <Rates organisation={organisation} projectId={projectId} />
      <Entries organisation={organisation} projectId={projectId} />
      {can(organisation, 'manageCatalog') && (
        <Settings organisation={organisation} project={project.data} />
      )}
    </div>
  );
}

function Stat({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="rounded-lg border bg-background p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-lg font-semibold">{children}</div>
      {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

function Consumption({
  organisation,
  projectId,
}: {
  organisation: Organisation;
  projectId: string;
}) {
  const consumption = useQuery(consumptionQuery(organisation.id, projectId));
  const currency = organisation.currency;
  const queryClient = useQueryClient();
  const wasRecalculating = useRef(false);
  const recalculating = consumption.data?.recalculating ?? false;

  // When a recalculation finishes, the entries' rates and amounts have changed too.
  useEffect(() => {
    if (wasRecalculating.current && !recalculating) {
      void queryClient.invalidateQueries({
        queryKey: entriesQuery(organisation.id, projectId).queryKey,
      });
    }
    wasRecalculating.current = recalculating;
  }, [recalculating, queryClient, organisation.id, projectId]);

  if (consumption.isPending) {
    return <PageLoading />;
  }
  if (consumption.isError) {
    return <ErrorAlert title="The consumption could not be loaded" error={consumption.error} />;
  }
  const c = consumption.data;
  return (
    <>
      {c.recalculating && (
        <Alert>
          <AlertDescription>
            Recalculating with changed rates. These are the figures before the change; they update
            by themselves when it finishes.
          </AlertDescription>
        </Alert>
      )}
      <section aria-label="Budget and consumption" className="grid gap-3 sm:grid-cols-3">
        <Stat label="Consumed" hint={<ConsumptionBar percent={c.consumedPercent} />}>
          {money(c.consumedAmount, currency)}{' '}
          <span className="text-sm font-normal text-muted-foreground">{c.consumedPercent}%</span>
        </Stat>
        <Stat label="Budget">{money(c.budgetAmount, currency)}</Stat>
        <Stat label="Remaining">{money(c.remainingAmount, currency)}</Stat>
        <Stat label="Burn rate / week" hint={`Last 28 days to ${day(c.today)}`}>
          {money(c.burnRatePerWeek, currency)}
        </Stat>
        <Stat label="Runway" hint="At the current pace; not a forecast of the finish">
          {c.runwayWeeks === null ? '—' : `${c.runwayWeeks} weeks`}
        </Stat>
        <Stat
          label="Hours"
          hint={
            c.unvaluedHours === '0.00'
              ? 'All valued'
              : `${hours(c.unvaluedHours)} without a rate, not in the amounts`
          }
        >
          {hours(c.consumedHours)}
        </Stat>
      </section>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2 className="text-lg">Consumption per week</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <WeeklyChart weeks={c.weeks} currency={currency} />
        </CardContent>
      </Card>
    </>
  );
}

function Rates({ organisation, projectId }: { organisation: Organisation; projectId: string }) {
  const rates = useQuery(projectRatesQuery(organisation.id, projectId));
  const people = useQuery(peopleQuery(organisation.id));
  const name = new Map(people.data?.map((person) => [person.id, person.name]));

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="text-lg">Project rates</h2>
        </CardTitle>
        <CardDescription>
          They override a person’s default rate on this project from their start date. Rates are
          managed on each person’s page.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {rates.isPending ? (
          <PageLoading />
        ) : rates.isError ? (
          <ErrorAlert title="The rates could not be loaded" error={rates.error} />
        ) : rates.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">None: everyone’s default rate applies.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                <TableHead className="text-right">Rate / hour</TableHead>
                <TableHead>From</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rates.data.map((rate) => (
                <TableRow key={rate.id}>
                  <TableCell>
                    <Link
                      className="hover:underline"
                      to={`/orgs/${organisation.id}/people/${rate.personId}`}
                    >
                      {name.get(rate.personId) ?? 'Unknown person'}
                    </Link>
                  </TableCell>
                  <TableCell className="text-right">
                    {money(rate.rate, organisation.currency)}
                  </TableCell>
                  <TableCell>{day(rate.effectiveFrom)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function Entries({ organisation, projectId }: { organisation: Organisation; projectId: string }) {
  const entries = useInfiniteQuery(entriesQuery(organisation.id, projectId));
  const items = entries.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="text-lg">Time entries</h2>
        </CardTitle>
        <CardDescription>Newest first, with the rate each entry was valued with.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {entries.isPending ? (
          <PageLoading />
        ) : entries.isError ? (
          <ErrorAlert title="The entries could not be loaded" error={entries.error} />
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No entries yet. They arrive with imports.</p>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Person</TableHead>
                  <TableHead className="text-right">Hours</TableHead>
                  <TableHead className="text-right">Rate</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Description</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="whitespace-nowrap">{day(entry.workDate)}</TableCell>
                    <TableCell>{entry.personName}</TableCell>
                    <TableCell className="text-right">{entry.hours}</TableCell>
                    <TableCell className="text-right">
                      {entry.rate === null ? '—' : money(entry.rate, organisation.currency)}
                    </TableCell>
                    <TableCell className="text-right">
                      {entry.valuedAmount === null ? (
                        <Badge variant="outline">no rate</Badge>
                      ) : (
                        money(entry.valuedAmount, organisation.currency)
                      )}
                    </TableCell>
                    <TableCell className="max-w-64 truncate text-muted-foreground">
                      {entry.description}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {entries.hasNextPage && (
              <Button
                variant="outline"
                disabled={entries.isFetchingNextPage}
                onClick={() => void entries.fetchNextPage()}
              >
                Show more
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Settings({ organisation, project }: { organisation: Organisation; project: Project }) {
  const queryClient = useQueryClient();
  const clients = useQuery(clientsQuery(organisation.id));
  const path = { organisationId: organisation.id, projectId: project.id };
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: organisationKey(organisation.id) });

  const update = useMutation({
    mutationFn: (body: { clientId: string; code: string; name: string; budgetAmount: string }) =>
      unwrap(
        api.PATCH('/api/orgs/{organisationId}/projects/{projectId}', { params: { path }, body }),
      ),
    onSuccess: refresh,
  });
  const setStatus = useMutation({
    mutationFn: (action: 'archive' | 'reactivate') =>
      unwrap(
        action === 'archive'
          ? api.POST('/api/orgs/{organisationId}/projects/{projectId}/archive', {
              params: { path },
            })
          : api.POST('/api/orgs/{organisationId}/projects/{projectId}/reactivate', {
              params: { path },
            }),
      ),
    onSuccess: refresh,
  });

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    update.mutate({
      clientId: textOf(form, 'clientId'),
      code: textOf(form, 'code').trim().toUpperCase(),
      name: textOf(form, 'name').trim(),
      budgetAmount: textOf(form, 'budgetAmount').trim(),
    });
  };
  const failed = update.error ?? setStatus.error;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="text-lg">Project settings</h2>
        </CardTitle>
        <CardDescription>Every change is recorded in the audit log.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {failed && <ErrorAlert title="That didn’t work" error={failed} />}
        {update.isSuccess && <p className="text-sm text-muted-foreground">Saved.</p>}
        <form key={JSON.stringify(project)} className="grid gap-4 sm:grid-cols-2" onSubmit={submit}>
          <Field>
            <FieldLabel htmlFor="settings-client">Client</FieldLabel>
            <NativeSelect
              id="settings-client"
              name="clientId"
              defaultValue={project.clientId}
              className="w-full"
            >
              {clients.data?.map((client) => (
                <NativeSelectOption key={client.id} value={client.id}>
                  {client.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor="settings-code">Code</FieldLabel>
            <Input
              id="settings-code"
              name="code"
              required
              pattern={CODE}
              defaultValue={project.code}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="settings-name">Name</FieldLabel>
            <Input
              id="settings-name"
              name="name"
              required
              maxLength={200}
              defaultValue={project.name}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="settings-budget">Budget ({organisation.currency})</FieldLabel>
            <Input
              id="settings-budget"
              name="budgetAmount"
              required
              inputMode="decimal"
              pattern={AMOUNT}
              defaultValue={project.budgetAmount}
            />
          </Field>
          <div className="flex flex-wrap gap-3 sm:col-span-2">
            <Button type="submit" disabled={update.isPending}>
              Save changes
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={setStatus.isPending}
              onClick={() => {
                setStatus.mutate(project.status === 'active' ? 'archive' : 'reactivate');
              }}
            >
              {project.status === 'active' ? 'Archive project' : 'Reactivate project'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
