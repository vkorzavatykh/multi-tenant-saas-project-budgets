import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useOutletContext } from 'react-router';
import { ErrorAlert, PageLoading, PageMessage } from '@/components/page-state';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { hasStatus, type Organisation } from '@/lib/api';
import { type AuditNames, describeEntry } from '@/lib/audit';
import { auditQuery, clientsQuery, peopleQuery, projectsQuery } from '@/lib/catalog';
import { can } from '@/lib/organisations';

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Who changed what and when, newest first (AUD-03): owners and admins only. */
export function AuditLogPage() {
  const organisation = useOutletContext<Organisation>();

  // The API refuses everyone else (ACC-01); the page says so instead of showing an error.
  if (!can(organisation, 'readAuditLog')) {
    return (
      <PageMessage title="Audit log">Only owners and admins can read the audit log.</PageMessage>
    );
  }
  return <AuditLog organisation={organisation} />;
}

function AuditLog({ organisation }: { organisation: Organisation }) {
  const log = useInfiniteQuery(auditQuery(organisation.id));
  const people = useQuery(peopleQuery(organisation.id));
  const projects = useQuery(projectsQuery(organisation.id));
  const clients = useQuery(clientsQuery(organisation.id));
  const lookup = <T extends { id: string }>(rows: T[] | undefined, label: (row: T) => string) => {
    const byId = new Map(rows?.map((row) => [row.id, label(row)]));
    return (id: string) => byId.get(id);
  };
  const names: AuditNames = {
    person: lookup(people.data, (person) => person.name),
    project: lookup(projects.data, (project) => project.code),
    client: lookup(clients.data, (client) => client.name),
  };
  const entries = log.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1 className="text-lg">Audit log</h1>
        </CardTitle>
        <CardDescription>
          Every change to the organisation, its members, projects and rates, newest first. Entries
          can’t be edited or deleted.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {log.isPending ? (
          <PageLoading />
        ) : log.isError ? (
          hasStatus(log.error, 403) ? (
            <p className="text-sm">Only owners and admins can read the audit log.</p>
          ) : (
            <ErrorAlert title="The audit log could not be loaded" error={log.error} />
          )
        ) : entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">No changes recorded yet.</p>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Who</TableHead>
                  <TableHead>What</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      <time dateTime={entry.createdAt}>
                        {when.format(new Date(entry.createdAt))}
                      </time>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {entry.actor?.name ?? 'System'}
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      {describeEntry(entry, names, organisation.currency)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {log.hasNextPage && (
              <Button
                variant="outline"
                disabled={log.isFetchingNextPage}
                onClick={() => void log.fetchNextPage()}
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
