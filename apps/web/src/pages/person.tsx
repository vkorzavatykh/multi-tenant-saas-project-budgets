import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type SubmitEvent, useState } from 'react';
import { Link, useOutletContext, useParams } from 'react-router';
import { ErrorAlert, PageLoading, PageMessage } from '@/components/page-state';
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
import { api, type Organisation, type Schemas, unwrap } from '@/lib/api';
import { organisationKey, peopleQuery, personRatesQuery, projectsQuery } from '@/lib/catalog';
import { day, money } from '@/lib/format';
import { useConfirm } from '@/lib/confirm';
import { textOf } from '@/lib/forms';
import { can } from '@/lib/organisations';
import { RATE } from '@/lib/patterns';

type Person = Schemas['PersonDto'];
type Rate = Schemas['RateDto'];

const DEFAULT_SCOPE = 'default';

/** A person and their rates: a default rate, and rates for projects that override it (RATE-01, RATE-02). */
export function PersonPage() {
  const organisation = useOutletContext<Organisation>();
  const { personId = '' } = useParams();
  const people = useQuery(peopleQuery(organisation.id));
  const person = people.data?.find((candidate) => candidate.id === personId);

  if (people.isPending) {
    return <PageLoading />;
  }
  if (people.isError) {
    return <ErrorAlert title="The person could not be loaded" error={people.error} />;
  }
  if (!person) {
    return <PageMessage title="Person not found" />;
  }
  return (
    <div className="space-y-6">
      <div>
        <Link
          className="text-sm text-muted-foreground hover:underline"
          to={`/orgs/${organisation.id}/people`}
        >
          ← People
        </Link>
        <h1 className="mt-1 text-xl font-semibold">{person.name}</h1>
        <p className="text-sm text-muted-foreground">{person.email}</p>
      </div>
      <Rates organisation={organisation} person={person} />
      {can(organisation, 'manageCatalog') && (
        <Details organisation={organisation} person={person} />
      )}
    </div>
  );
}

function Rates({ organisation, person }: { organisation: Organisation; person: Person }) {
  const organisationId = organisation.id;
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const rates = useQuery(personRatesQuery(organisationId, person.id));
  const projects = useQuery(projectsQuery(organisationId));
  const manage = can(organisation, 'manageCatalog');
  const [editing, setEditing] = useState<string>();
  const projectCode = new Map(
    projects.data?.map((project) => [project.id, `${project.code} · ${project.name}`]),
  );
  // A rate change revalues entries before it answers (RATE-03): dashboard and projects refresh too.
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: organisationKey(organisationId) });

  const create = useMutation({
    mutationFn: (body: { rate: string; effectiveFrom: string; projectId: string | null }) =>
      unwrap(
        api.POST('/api/orgs/{organisationId}/people/{personId}/rates', {
          params: { path: { organisationId, personId: person.id } },
          body,
        }),
      ),
    onSuccess: refresh,
  });
  const update = useMutation({
    mutationFn: ({ rateId, ...body }: { rateId: string; rate: string; effectiveFrom: string }) =>
      unwrap(
        api.PATCH('/api/orgs/{organisationId}/rates/{rateId}', {
          params: { path: { organisationId, rateId } },
          body,
        }),
      ),
    onSuccess: async () => {
      setEditing(undefined);
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (rateId: string) =>
      unwrap(
        api.DELETE('/api/orgs/{organisationId}/rates/{rateId}', {
          params: { path: { organisationId, rateId } },
        }),
      ),
    onSuccess: refresh,
  });
  const failed = create.error ?? update.error ?? remove.error;

  const add = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const scope = textOf(data, 'scope');
    create.mutate(
      {
        rate: textOf(data, 'rate').trim(),
        effectiveFrom: textOf(data, 'effectiveFrom'),
        projectId: scope === DEFAULT_SCOPE ? null : scope,
      },
      {
        onSuccess: () => {
          form.reset();
        },
      },
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="text-lg">Rates</h2>
        </CardTitle>
        <CardDescription>
          A rate applies from its start date until the next one in the same scope. A project rate
          overrides the default rate on that project. Changing a rate revalues the affected entries.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {failed && <ErrorAlert title="That didn’t work" error={failed} />}
        {rates.isPending ? (
          <PageLoading />
        ) : rates.isError ? (
          <ErrorAlert title="The rates could not be loaded" error={rates.error} />
        ) : rates.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No rates yet: this person’s hours stay unvalued until they have one.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Scope</TableHead>
                <TableHead className="text-right">Rate / hour</TableHead>
                <TableHead>From</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rates.data.map((rate) => {
                const scope =
                  rate.projectId === null
                    ? 'Default'
                    : (projectCode.get(rate.projectId) ?? 'Project');
                return editing === rate.id ? (
                  <EditRateRow
                    key={rate.id}
                    rate={rate}
                    scope={scope}
                    pending={update.isPending}
                    onSave={(changes) => {
                      update.mutate({ rateId: rate.id, ...changes });
                    }}
                    onCancel={() => {
                      setEditing(undefined);
                    }}
                  />
                ) : (
                  <TableRow key={rate.id}>
                    <TableCell>{scope}</TableCell>
                    <TableCell className="text-right">
                      {money(rate.rate, organisation.currency)}
                    </TableCell>
                    <TableCell>{day(rate.effectiveFrom)}</TableCell>
                    <TableCell className="space-x-1 text-right">
                      {manage && (
                        <>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Change the ${scope} rate from ${day(rate.effectiveFrom)}`}
                            onClick={() => {
                              setEditing(rate.id);
                            }}
                          >
                            Change
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Delete the ${scope} rate from ${day(rate.effectiveFrom)}`}
                            disabled={remove.isPending}
                            onClick={() => {
                              void confirm({
                                title: 'Delete this rate?',
                                description:
                                  'The entries valued with it are revalued with the rates that remain.',
                                confirmLabel: 'Delete rate',
                                destructive: true,
                              }).then((confirmed) => {
                                if (confirmed) {
                                  remove.mutate(rate.id);
                                }
                              });
                            }}
                          >
                            Delete
                          </Button>
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        {manage && (
          <form className="flex flex-wrap items-end gap-3" onSubmit={add}>
            <Field className="w-auto">
              <FieldLabel htmlFor="rate-scope">Scope</FieldLabel>
              <NativeSelect id="rate-scope" name="scope" defaultValue={DEFAULT_SCOPE}>
                <NativeSelectOption value={DEFAULT_SCOPE}>Default</NativeSelectOption>
                {projects.data?.map((project) => (
                  <NativeSelectOption key={project.id} value={project.id}>
                    {project.code} · {project.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field className="w-36">
              <FieldLabel htmlFor="rate-value">Rate ({organisation.currency})</FieldLabel>
              <Input
                id="rate-value"
                name="rate"
                required
                inputMode="decimal"
                pattern={RATE}
                placeholder="85.00"
              />
            </Field>
            <Field className="w-44">
              <FieldLabel htmlFor="rate-from">From</FieldLabel>
              <Input id="rate-from" name="effectiveFrom" type="date" required />
            </Field>
            <Button type="submit" disabled={create.isPending}>
              Add rate
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

function EditRateRow({
  rate,
  scope,
  pending,
  onSave,
  onCancel,
}: {
  rate: Rate;
  scope: string;
  pending: boolean;
  onSave: (changes: { rate: string; effectiveFrom: string }) => void;
  onCancel: () => void;
}) {
  return (
    <TableRow>
      <TableCell colSpan={4}>
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            onSave({
              rate: textOf(data, 'rate').trim(),
              effectiveFrom: textOf(data, 'effectiveFrom'),
            });
          }}
        >
          <span className="text-sm">{scope}</span>
          <Input
            name="rate"
            aria-label="Rate"
            className="w-32"
            required
            inputMode="decimal"
            pattern={RATE}
            defaultValue={rate.rate}
          />
          <Input
            name="effectiveFrom"
            aria-label="From"
            className="w-44"
            type="date"
            required
            defaultValue={rate.effectiveFrom}
          />
          <Button type="submit" size="sm" disabled={pending}>
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </form>
      </TableCell>
    </TableRow>
  );
}

function Details({ organisation, person }: { organisation: Organisation; person: Person }) {
  const queryClient = useQueryClient();
  const update = useMutation({
    mutationFn: (body: { name: string; email: string }) =>
      unwrap(
        api.PATCH('/api/orgs/{organisationId}/people/{personId}', {
          params: { path: { organisationId: organisation.id, personId: person.id } },
          body,
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: organisationKey(organisation.id) }),
  });

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    update.mutate({ name: textOf(data, 'name').trim(), email: textOf(data, 'email').trim() });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="text-lg">Details</h2>
        </CardTitle>
        <CardDescription>The import matches entries to this person by email.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {update.isError && (
          <ErrorAlert title="The changes could not be saved" error={update.error} />
        )}
        <form
          key={`${person.name}/${person.email}`}
          className="flex flex-wrap items-end gap-3"
          onSubmit={submit}
        >
          <Field className="w-auto flex-1">
            <FieldLabel htmlFor="person-name">Name</FieldLabel>
            <Input
              id="person-name"
              name="name"
              required
              maxLength={200}
              defaultValue={person.name}
            />
          </Field>
          <Field className="w-auto flex-1">
            <FieldLabel htmlFor="person-email">Email</FieldLabel>
            <Input
              id="person-email"
              name="email"
              type="email"
              required
              defaultValue={person.email}
            />
          </Field>
          <Button type="submit" disabled={update.isPending}>
            Save
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
