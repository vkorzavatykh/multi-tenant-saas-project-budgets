import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type SubmitEvent, useState } from 'react';
import { useOutletContext } from 'react-router';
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
import { api, type Organisation, type Schemas, unwrap } from '@/lib/api';
import { clientsQuery, organisationKey } from '@/lib/catalog';
import { textOf } from '@/lib/forms';
import { can } from '@/lib/organisations';

type Client = Schemas['ClientDto'];

export function ClientsPage() {
  const organisation = useOutletContext<Organisation>();
  const organisationId = organisation.id;
  const queryClient = useQueryClient();
  const clients = useQuery(clientsQuery(organisationId));
  const manage = can(organisation, 'manageCatalog');
  const [editing, setEditing] = useState<string>();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: organisationKey(organisationId) });

  const create = useMutation({
    mutationFn: (name: string) =>
      unwrap(
        api.POST('/api/orgs/{organisationId}/clients', {
          params: { path: { organisationId } },
          body: { name },
        }),
      ),
    onSuccess: refresh,
  });
  const rename = useMutation({
    mutationFn: ({ clientId, name }: { clientId: string; name: string }) =>
      unwrap(
        api.PATCH('/api/orgs/{organisationId}/clients/{clientId}', {
          params: { path: { organisationId, clientId } },
          body: { name },
        }),
      ),
    onSuccess: async () => {
      setEditing(undefined);
      await refresh();
    },
  });
  const failed = create.error ?? rename.error;

  const add = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    create.mutate(textOf(new FormData(form), 'name').trim(), {
      onSuccess: () => {
        form.reset();
      },
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1 className="text-lg">Clients</h1>
        </CardTitle>
        <CardDescription>The companies your projects are for.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {failed && <ErrorAlert title="That didn’t work" error={failed} />}
        {manage && (
          <form className="flex gap-3" onSubmit={add}>
            <Input
              name="name"
              aria-label="New client’s name"
              placeholder="Client name"
              required
              maxLength={200}
            />
            <Button type="submit" disabled={create.isPending}>
              Add client
            </Button>
          </form>
        )}
        {clients.isPending ? (
          <PageLoading />
        ) : clients.isError ? (
          <ErrorAlert title="The clients could not be loaded" error={clients.error} />
        ) : clients.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">No clients yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {clients.data.map((client) =>
                editing === client.id ? (
                  <RenameRow
                    key={client.id}
                    client={client}
                    pending={rename.isPending}
                    onSave={(name) => {
                      rename.mutate({ clientId: client.id, name });
                    }}
                    onCancel={() => {
                      setEditing(undefined);
                    }}
                  />
                ) : (
                  <TableRow key={client.id}>
                    <TableCell>{client.name}</TableCell>
                    <TableCell className="text-right">
                      {manage && (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Rename ${client.name}`}
                          onClick={() => {
                            setEditing(client.id);
                          }}
                        >
                          Rename
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ),
              )}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function RenameRow({
  client,
  pending,
  onSave,
  onCancel,
}: {
  client: Client;
  pending: boolean;
  onSave: (name: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(client.name);
  return (
    <TableRow>
      <TableCell colSpan={2}>
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            onSave(name.trim());
          }}
        >
          <Input
            aria-label={`New name for ${client.name}`}
            value={name}
            required
            maxLength={200}
            onChange={(event) => {
              setName(event.target.value);
            }}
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
