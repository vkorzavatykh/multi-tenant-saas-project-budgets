import { queryOptions } from '@tanstack/react-query';
import { api, type Organisation, type Permission, unwrap } from './api';

/** The signed-in user's organisations, with their role in each. */
export const organisationsQuery = queryOptions({
  queryKey: ['organisations'],
  queryFn: () => unwrap(api.GET('/api/orgs')),
});

/** One organisation with the caller's role and permissions; 404 if they aren't a member (TEN-01). */
export function organisationQuery(organisationId: string) {
  return queryOptions({
    queryKey: ['organisations', organisationId],
    queryFn: () =>
      unwrap(api.GET('/api/orgs/{organisationId}', { params: { path: { organisationId } } })),
  });
}

/**
 * Whether to offer an action. Only a convenience: the API checks the permission on every call (ACC-01),
 * and the list comes from the API, so the UI never keeps its own copy of the matrix.
 */
export function can(organisation: Organisation, permission: Permission): boolean {
  return organisation.permissions.includes(permission);
}

const LAST_ORGANISATION = 'project-budgets:last-organisation';

/** The organisation to open next time, kept in this browser only. */
export function rememberOrganisation(organisationId: string | null): void {
  try {
    if (organisationId === null) {
      localStorage.removeItem(LAST_ORGANISATION);
    } else {
      localStorage.setItem(LAST_ORGANISATION, organisationId);
    }
  } catch {
    // Storage can be unavailable (private mode, blocked site data); the first organisation opens then.
  }
}

export function lastOrganisation(): string | null {
  try {
    return localStorage.getItem(LAST_ORGANISATION);
  } catch {
    return null;
  }
}
