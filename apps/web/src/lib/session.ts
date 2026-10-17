import { queryOptions, useQuery } from '@tanstack/react-query';
import { ApiError } from './api';
import { authClient } from './auth';

/** The signed-in user and session, or null when signed out. */
export const sessionQuery = queryOptions({
  queryKey: ['session'],
  queryFn: async () => {
    const { data, error } = await authClient.getSession();
    if (error) {
      throw new ApiError(error.status, error.message ?? 'The session could not be read');
    }
    return data;
  },
  staleTime: 60_000,
});

export function useSession() {
  return useQuery(sessionQuery);
}
