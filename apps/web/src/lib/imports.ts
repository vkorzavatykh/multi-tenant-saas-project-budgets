import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { api, type Schemas, unwrap } from './api';
import { organisationKey } from './catalog';

export type Import = Schemas['ImportDto'];

const POLL_MS = 2_000;
const isActive = (item: Import) => item.status === 'queued' || item.status === 'running';

export function importsQuery(organisationId: string) {
  return infiniteQueryOptions({
    queryKey: [...organisationKey(organisationId), 'imports'],
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET('/api/orgs/{organisationId}/imports', {
          params: { path: { organisationId }, query: { limit: 20, cursor: pageParam } },
        }),
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    // The history follows imports that are still queued or running.
    refetchInterval: (query) =>
      query.state.data?.pages.some((page) => page.items.some(isActive)) ? POLL_MS : false,
  });
}

export function importQuery(organisationId: string, importId: string) {
  return queryOptions({
    queryKey: [...organisationKey(organisationId), 'import', importId],
    queryFn: () =>
      unwrap(
        api.GET('/api/orgs/{organisationId}/imports/{importId}', {
          params: { path: { organisationId, importId } },
        }),
      ),
    refetchInterval: (query) => (query.state.data && isActive(query.state.data) ? POLL_MS : false),
  });
}

export function rowErrorsQuery(organisationId: string, importId: string) {
  return infiniteQueryOptions({
    queryKey: [...organisationKey(organisationId), 'import', importId, 'errors'],
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET('/api/orgs/{organisationId}/imports/{importId}/errors', {
          params: { path: { organisationId, importId }, query: { after: pageParam, limit: 100 } },
        }),
      ),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (page) => page.nextAfter ?? undefined,
  });
}

/**
 * The upload's form. The browser may label a .csv file `application/vnd.ms-excel`; the API takes only a
 * text type (docs/security.md §5), so the file goes as text/csv.
 */
export function uploadForm(source: string, file: File): FormData {
  const form = new FormData();
  form.append('source', source);
  form.append('file', new File([file], file.name, { type: 'text/csv' }));
  return form;
}

/** Uploads a CSV file; the import itself runs in the worker. */
export function uploadImport(organisationId: string, source: string, file: File) {
  const form = uploadForm(source, file);
  return unwrap(
    api.POST('/api/orgs/{organisationId}/imports', {
      params: { path: { organisationId } },
      // The generated type calls the file a string (OpenAPI's binary); the form carries the real one.
      body: { source, file: file.name },
      bodySerializer: () => form,
    }),
  );
}

/** Where the uploaded file is downloaded from: through the API, never a storage URL (TEN-06). */
export function importFileUrl(organisationId: string, importId: string): string {
  return `/api/orgs/${organisationId}/imports/${importId}/file`;
}

/** "12 created · 3 updated · 85 unchanged · 2 rejected", once the import is done. */
export function importOutcome(item: Import): string {
  if (item.status !== 'done') {
    return '';
  }
  return [
    `${String(item.rowsCreated ?? 0)} created`,
    `${String(item.rowsUpdated ?? 0)} updated`,
    `${String(item.rowsUnchanged ?? 0)} unchanged`,
    `${String(item.rowsRejected ?? 0)} rejected`,
  ].join(' · ');
}
