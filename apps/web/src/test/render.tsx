import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { routes } from '@/routes';

/** The whole app at a path, with a fresh cache, as a deep link would open it. */
export function renderApp(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const { unmount } = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  const location = () => router.state.location.pathname + router.state.location.search;
  return { router, location, unmount, user: userEvent.setup() };
}

/**
 * Text as Testing Library compares it: it collapses the DOM's whitespace, including the no-break spaces
 * some locales put in amounts, but not the expected string's.
 */
export function shown(text: string): string {
  return text.replace(/\s+/g, ' ');
}

/** A pattern that finds the text inside a longer one, compared as `shown` does. */
export function including(text: string): RegExp {
  return new RegExp(shown(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
}
