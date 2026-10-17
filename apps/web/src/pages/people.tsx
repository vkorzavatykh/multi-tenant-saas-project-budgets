import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SubmitEvent } from 'react';
import { Link, useOutletContext } from 'react-router';
import { ErrorAlert, PageLoading } from '@/components/page-state';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api, type Organisation, unwrap } from '@/lib/api';
import { organisationKey, peopleQuery } from '@/lib/catalog';
import { textOf } from '@/lib/forms';
import { can } from '@/lib/organisations';

/** The people whose hours are imported; not the same as members, who sign in (docs/domain.md §2). */
export function PeoplePage() {
  const organisation = useOutletContext<Organisation>();
  const organisationId = organisation.id;
  const queryClient = useQueryClient();
  const people = useQuery(peopleQuery(organisationId));

  const create = useMutation({
    mutationFn: (body: { name: string; email: string }) =>
      unwrap(
        api.POST('/api/orgs/{organisationId}/people', {
          params: { path: { organisationId } },
          body,
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: organisationKey(organisationId) }),
  });

  const add = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    create.mutate(
      { name: textOf(data, 'name').trim(), email: textOf(data, 'email').trim() },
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
          <h1 className="text-lg">People</h1>
        </CardTitle>
        <CardDescription>
          Whose hours are imported, matched by email. Each person has rates; they don’t need to sign
          in.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {create.isError && (
          <ErrorAlert title="The person could not be added" error={create.error} />
        )}
        {can(organisation, 'manageCatalog') && (
          <form className="flex flex-wrap gap-3" onSubmit={add}>
            <Input
              name="name"
              aria-label="New person’s name"
              placeholder="Name"
              required
              maxLength={200}
              className="w-auto flex-1"
            />
            <Input
              name="email"
              type="email"
              aria-label="New person’s email"
              placeholder="Email"
              required
              className="w-auto flex-1"
            />
            <Button type="submit" disabled={create.isPending}>
              Add person
            </Button>
          </form>
        )}
        {people.isPending ? (
          <PageLoading />
        ) : people.isError ? (
          <ErrorAlert title="The people could not be loaded" error={people.error} />
        ) : people.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">No people yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {people.data.map((person) => (
                <TableRow key={person.id}>
                  <TableCell>
                    <Link
                      className="font-medium hover:underline"
                      to={`/orgs/${organisationId}/people/${person.id}`}
                    >
                      {person.name}
                    </Link>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{person.email}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
