import { describe, expect, it } from 'vitest';
import { safeNext, withNext } from './navigation';

describe('safeNext', () => {
  it('keeps a path inside the app', () => {
    expect(safeNext('/orgs/1/members')).toBe('/orgs/1/members');
    expect(safeNext('/invitations/accept?token=abc')).toBe('/invitations/accept?token=abc');
  });

  it('ignores anything that could leave the site', () => {
    for (const value of [
      null,
      undefined,
      '',
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      'javascript:alert(1)',
    ]) {
      expect(safeNext(value), String(value)).toBe('/');
    }
  });
});

describe('withNext', () => {
  it('carries the destination, and leaves it out for the start page', () => {
    expect(withNext('/sign-in', '/orgs/1?x=y')).toBe('/sign-in?next=%2Forgs%2F1%3Fx%3Dy');
    expect(withNext('/sign-up', '/')).toBe('/sign-up');
  });
});
