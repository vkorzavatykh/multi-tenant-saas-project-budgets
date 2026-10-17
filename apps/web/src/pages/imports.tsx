import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { type SubmitEvent, useState } from 'react';
import { Link, useOutletContext } from 'react-router';
import { ImportStatus } from '@/components/import-status';
import { ErrorAlert, PageLoading } from '@/components/page-state';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { Organisation } from '@/lib/api';
import { organisationKey } from '@/lib/catalog';
import { textOf } from '@/lib/forms';
import { importOutcome, importsQuery, uploadImport } from '@/lib/imports';
import { can } from '@/lib/organisations';

const HEADER = 'external_id,date,person_email,project_code,hours,description';
const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** CSV uploads and their history (architecture §9, docs/domain.md §6). */
export function ImportsPage() {
  const organisation = useOutletContext<Organisation>();

  return (
    <div className="space-y-6">
      {can(organisation, 'uploadImports') && <Upload organisation={organisation} />}
      <History organisation={organisation} />
    </div>
  );
}

function Upload({ organisation }: { organisation: Organisation }) {
  const queryClient = useQueryClient();
  const [uploaded, setUploaded] = useState<string>();
  const [file, setFile] = useState<File>();
  const upload = useMutation({
    mutationFn: ({ source, file }: { source: string; file: File }) =>
      uploadImport(organisation.id, source, file),
    onSuccess: async (created) => {
      setUploaded(created.id);
      await queryClient.invalidateQueries({ queryKey: organisationKey(organisation.id) });
    },
  });

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (file) {
      setUploaded(undefined);
      upload.mutate({ source: textOf(data, 'source').trim(), file });
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1 className="text-lg">Import time entries</h1>
        </CardTitle>
        <CardDescription>
          A CSV file with the header <code className="text-xs">{HEADER}</code>, up to 10 MB and
          100,000 rows. A row already imported from the same source is updated, never duplicated;
          nothing is ever deleted.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {upload.isError && <ErrorAlert title="The file was not accepted" error={upload.error} />}
        {uploaded && (
          <p className="text-sm">
            Uploaded. The import runs in the background:{' '}
            <Link
              className="underline underline-offset-4"
              to={`/orgs/${organisation.id}/imports/${uploaded}`}
            >
              follow it here
            </Link>
            .
          </p>
        )}
        <form className="flex flex-wrap items-end gap-3" onSubmit={submit}>
          <Field className="w-48">
            <FieldLabel htmlFor="import-source">Source</FieldLabel>
            <Input
              id="import-source"
              name="source"
              required
              defaultValue="toggl"
              pattern="[a-z0-9][a-z0-9\-]{0,39}"
            />
            <FieldDescription>The tool the file comes from.</FieldDescription>
          </Field>
          <Field className="w-auto min-w-64 flex-1">
            <FieldLabel htmlFor="import-file">File</FieldLabel>
            <Input
              id="import-file"
              type="file"
              accept=".csv,text/csv"
              onChange={(event) => {
                setFile(event.target.files?.[0]);
              }}
            />
            <FieldDescription>&nbsp;</FieldDescription>
          </Field>
          <div className="pb-6">
            <Button type="submit" disabled={!file || upload.isPending}>
              {upload.isPending ? 'Uploading…' : 'Upload'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function History({ organisation }: { organisation: Organisation }) {
  const imports = useInfiniteQuery(importsQuery(organisation.id));
  const items = imports.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="text-lg">History</h2>
        </CardTitle>
        <CardDescription>
          Newest first. One organisation’s imports run one at a time, in upload order.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {imports.isPending ? (
          <PageLoading />
        ) : imports.isError ? (
          <ErrorAlert title="The imports could not be loaded" error={imports.error} />
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No imports yet.</p>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Uploaded</TableHead>
                  <TableHead>File</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Result</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {when.format(new Date(item.createdAt))}
                      <div>{item.uploadedBy.name}</div>
                    </TableCell>
                    <TableCell>
                      <Link
                        className="font-medium hover:underline"
                        to={`/orgs/${organisation.id}/imports/${item.id}`}
                      >
                        {item.fileName}
                      </Link>
                      <div className="text-muted-foreground">
                        {item.source} · {item.rowCount} rows
                      </div>
                    </TableCell>
                    <TableCell>
                      <ImportStatus status={item.status} />
                    </TableCell>
                    <TableCell className="whitespace-normal text-muted-foreground">
                      {item.status === 'failed' ? item.error : importOutcome(item)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {imports.hasNextPage && (
              <Button
                variant="outline"
                disabled={imports.isFetchingNextPage}
                onClick={() => void imports.fetchNextPage()}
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
