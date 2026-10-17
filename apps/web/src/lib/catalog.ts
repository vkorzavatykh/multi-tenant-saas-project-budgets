import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { api, unwrap } from './api';

// Everything of one organisation sits under ['organisations', id], so a change that revalues entries can
// refresh it all at once: a rate change recalculates totals before it answers (RATE-03).

export function organisationKey(organisationId: string) {
  return ['organisations', organisationId] as const;
}

const params = (organisationId: string) => ({ params: { path: { organisationId } } });

export function clientsQuery(organisationId: string) {
  return queryOptions({
    queryKey: [...organisationKey(organisationId), 'clients'],
    queryFn: () => unwrap(api.GET('/api/orgs/{organisationId}/clients', params(organisationId))),
  });
}

export function projectsQuery(organisationId: string, status?: 'active' | 'archived') {
  return queryOptions({
    queryKey: [...organisationKey(organisationId), 'projects', status ?? 'all'],
    queryFn: () =>
      unwrap(
        api.GET('/api/orgs/{organisationId}/projects', {
          params: { path: { organisationId }, query: { status } },
        }),
      ),
  });
}

export function projectQuery(organisationId: string, projectId: string) {
  return queryOptions({
    queryKey: [...organisationKey(organisationId), 'project', projectId],
    queryFn: () =>
      unwrap(
        api.GET('/api/orgs/{organisationId}/projects/{projectId}', {
          params: { path: { organisationId, projectId } },
        }),
      ),
  });
}

// While a rate change is being applied (RATE-03), the figures are polled until it finishes.
const RECALCULATION_POLL_MS = 2_000;

export function consumptionQuery(organisationId: string, projectId: string) {
  return queryOptions({
    queryKey: [...organisationKey(organisationId), 'project', projectId, 'consumption'],
    refetchInterval: (query) => (query.state.data?.recalculating ? RECALCULATION_POLL_MS : false),
    queryFn: () =>
      unwrap(
        api.GET('/api/orgs/{organisationId}/projects/{projectId}/consumption', {
          params: { path: { organisationId, projectId } },
        }),
      ),
  });
}

export function projectRatesQuery(organisationId: string, projectId: string) {
  return queryOptions({
    queryKey: [...organisationKey(organisationId), 'project', projectId, 'rates'],
    queryFn: () =>
      unwrap(
        api.GET('/api/orgs/{organisationId}/projects/{projectId}/rates', {
          params: { path: { organisationId, projectId } },
        }),
      ),
  });
}

export const ENTRIES_PAGE_SIZE = 50;

export function entriesQuery(organisationId: string, projectId: string) {
  return infiniteQueryOptions({
    queryKey: [...organisationKey(organisationId), 'project', projectId, 'entries'],
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET('/api/orgs/{organisationId}/projects/{projectId}/entries', {
          params: {
            path: { organisationId, projectId },
            query: { limit: ENTRIES_PAGE_SIZE, cursor: pageParam },
          },
        }),
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

export function dashboardQuery(organisationId: string) {
  return queryOptions({
    queryKey: [...organisationKey(organisationId), 'dashboard'],
    refetchInterval: (query) =>
      query.state.data?.projects.some((project) => project.recalculating)
        ? RECALCULATION_POLL_MS
        : false,
    queryFn: () => unwrap(api.GET('/api/orgs/{organisationId}/dashboard', params(organisationId))),
  });
}

export function peopleQuery(organisationId: string) {
  return queryOptions({
    queryKey: [...organisationKey(organisationId), 'people'],
    queryFn: () => unwrap(api.GET('/api/orgs/{organisationId}/people', params(organisationId))),
  });
}

export function personRatesQuery(organisationId: string, personId: string) {
  return queryOptions({
    queryKey: [...organisationKey(organisationId), 'person', personId, 'rates'],
    queryFn: () =>
      unwrap(
        api.GET('/api/orgs/{organisationId}/people/{personId}/rates', {
          params: { path: { organisationId, personId } },
        }),
      ),
  });
}

export const AUDIT_PAGE_SIZE = 50;

export function auditQuery(organisationId: string) {
  return infiniteQueryOptions({
    queryKey: [...organisationKey(organisationId), 'audit-log'],
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET('/api/orgs/{organisationId}/audit-log', {
          params: {
            path: { organisationId },
            query: { limit: AUDIT_PAGE_SIZE, cursor: pageParam },
          },
        }),
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

export function alertsQuery(organisationId: string) {
  return queryOptions({
    queryKey: [...organisationKey(organisationId), 'alerts', 'open'],
    queryFn: () =>
      unwrap(
        api.GET('/api/orgs/{organisationId}/alerts', {
          params: { path: { organisationId }, query: { status: 'open' } },
        }),
      ),
  });
}
