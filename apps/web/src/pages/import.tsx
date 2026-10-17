import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, useOutletContext, useParams } from 'react-router';
import { ImportStatus } from '@/components/import-status';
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
import { importFileUrl, importOutcome, importQuery, rowErrorsQuery } from '@/lib/imports';

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** One import: what it did, the rows it rejected and why (IMP-04), and its file. */
export function ImportPage() {
  const organisation = useOutletContext<Organisation>();
  const { importId = '' } = useParams();
  const item = useQuery(importQuery(organisation.id, importId));

  if (item.isPending) {
    return <PageLoading />;
  }
  if (item.isError) {
    return hasStatus(item.error, 404) ? (
      <PageMessage title="Import not found" />
    ) : (
      <ErrorAlert title="The import could not be loaded" error={item.error} />
    );
  }
  const current = item.data;
  return (
    <div className="space-y-6">
      <div>
        <Link
          className="text-sm text-muted-foreground hover:underline"
          to={`/orgs/${organisation.id}/imports`}
        >
          ← Imports
        </Link>
        <h1 className="mt-1 flex flex-wrap items-center gap-2 text-xl font-semibold">
          {current.fileName} <ImportStatus status={current.status} />
        </h1>
        <p className="text-sm text-muted-foreground">
          {current.source} · {current.rowCount} rows · uploaded by {current.uploadedBy.name},{' '}
          {when.format(new Date(current.createdAt))}
        </p>
      </div>
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6 text-sm">
          <span>
            {current.status === 'done'
              ? importOutcome(current)
              : current.status === 'failed'
                ? current.error
                : 'Waiting for its turn or running; this page updates by itself.'}
          </span>
          <Button variant="outline" size="sm" asChild>
            <a href={importFileUrl(organisation.id, current.id)} download>
              Download the file
            </a>
          </Button>
        </CardContent>
      </Card>
      {current.status === 'done' && (current.rowsRejected ?? 0) > 0 && (
        <RejectedRows organisationId={organisation.id} importId={current.id} />
      )}
    </div>
  );
}

function RejectedRows({ organisationId, importId }: { organisationId: string; importId: string }) {
  const errors = useInfiniteQuery(rowErrorsQuery(organisationId, importId));
  const rows = errors.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="text-lg">Rejected rows</h2>
        </CardTitle>
        <CardDescription>
          Fix them in the file and upload it again: rows already imported stay as they are.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {errors.isPending ? (
          <PageLoading />
        ) : errors.isError ? (
          <ErrorAlert title="The rejected rows could not be loaded" error={errors.error} />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-16">Row</TableHead>
                  <TableHead>External ID</TableHead>
                  <TableHead>Code</TableHead>
                  <TableHead>Why</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.rowNumber}>
                    <TableCell>{row.rowNumber}</TableCell>
                    <TableCell>{row.externalId || '—'}</TableCell>
                    <TableCell>
                      <code className="text-xs">{row.code}</code>
                    </TableCell>
                    <TableCell className="whitespace-normal">{row.message}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {errors.hasNextPage && (
              <Button
                variant="outline"
                disabled={errors.isFetchingNextPage}
                onClick={() => void errors.fetchNextPage()}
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
