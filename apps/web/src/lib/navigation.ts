/**
 * Where to go after signing in or confirming an email address: a path in this app, or the start page.
 * Anything else, such as another origin, is ignored, so a link can't send a user off the site.
 */
export function safeNext(value: string | null | undefined): string {
  if (!value?.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) {
    return '/';
  }
  return value;
}

/** A sign-in or sign-up path that returns to `next` afterwards. */
export function withNext(path: '/sign-in' | '/sign-up', next: string): string {
  return next === '/' ? path : `${path}?next=${encodeURIComponent(next)}`;
}
