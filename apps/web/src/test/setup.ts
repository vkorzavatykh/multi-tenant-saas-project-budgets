import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// findBy… and waitFor wait up to 5 s instead of 1: the whole app renders in each test, and a busy CI
// runner or a parallel `pnpm verify` can take longer than a second for the first page.
configure({ asyncUtilTimeout: 5000 });

// jsdom has <dialog> without its methods. These open and close it as a browser does, minus the focus
// trap and the inert page, which the Playwright journeys check in a real browser.
Object.assign(HTMLDialogElement.prototype, {
  showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  },
  close(this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  },
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});
