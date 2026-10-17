import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fakeApi, organisationOf, type Reply, sessionOf } from '@/test/fake-api';
import { renderApp } from '@/test/render';

// jsdom's File and FormData don't survive Node's fetch, so the upload call itself is replaced here; the
// form it sends is tested in lib/imports.test.ts.
const uploads = vi.hoisted(() => [] as { source: string; file: File }[]);
vi.mock('@/lib/imports', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/imports')>()),
  uploadImport: (_organisationId: string, source: string, file: File) => {
    uploads.push({ source, file });
    return Promise.resolve({ id: 'new' });
  },
}));

const olga = { id: 'u-olga', email: 'olga@example.test', name: 'Olga' };
const imported = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  source: 'toggl',
  fileName: `${id}.csv`,
  fileSize: 1200,
  rowCount: 100,
  status: 'done',
  uploadedBy: { userId: 'u-olga', name: 'Olga' },
  rowsCreated: 90,
  rowsUpdated: 5,
  rowsUnchanged: 3,
  rowsRejected: 2,
  error: null,
  createdAt: '2026-10-17T10:00:00.000Z',
  startedAt: '2026-10-17T10:00:01.000Z',
  finishedAt: '2026-10-17T10:00:02.000Z',
  ...overrides,
});

function setUp(
  role: 'owner' | 'admin' | 'member',
  extra: Record<string, Reply | ((body: unknown, url: URL) => Reply)> = {},
) {
  const organisation = organisationOf('org-1', 'Acme Studio', role);
  return fakeApi({
    'GET /api/auth/get-session': { body: sessionOf(olga) },
    'GET /api/orgs': { body: [organisation] },
    'GET /api/orgs/org-1': { body: organisation },
    'GET /api/orgs/org-1/imports': {
      body: {
        items: [
          imported('september'),
          imported('august', {
            status: 'failed',
            error: 'The first row must be the header',
            rowsCreated: null,
          }),
          imported('october', { status: 'running', rowsCreated: null }),
        ],
        nextCursor: null,
      },
    },
    ...extra,
  });
}

describe('imports', () => {
  it('an admin uploads a CSV with its source, and the new import is linked', async () => {
    setUp('admin');
    const { user } = renderApp('/orgs/org-1/imports');

    const source = await screen.findByLabelText('Source');
    await user.clear(source);
    await user.type(source, 'harvest');
    await user.upload(
      screen.getByLabelText('File'),
      new File(['external_id,date\n'], 'week.csv', { type: 'application/vnd.ms-excel' }),
    );
    await user.click(screen.getByRole('button', { name: 'Upload' }));

    expect(await screen.findByRole('link', { name: 'follow it here' })).toHaveAttribute(
      'href',
      '/orgs/org-1/imports/new',
    );
    expect(uploads.map(({ source, file }) => ({ source, name: file.name }))).toEqual([
      { source: 'harvest', name: 'week.csv' },
    ]);
  });

  it('shows the history: what each import did, and why one failed', async () => {
    setUp('member');
    renderApp('/orgs/org-1/imports');

    const row = (name: string) => {
      const tr = screen.getByRole('link', { name }).closest('tr');
      if (!tr) {
        throw new Error(`no row for ${name}`);
      }
      return within(tr);
    };
    await screen.findByRole('link', { name: 'september.csv' });
    expect(
      row('september.csv').getByText('90 created · 5 updated · 3 unchanged · 2 rejected'),
    ).toBeInTheDocument();
    expect(row('august.csv').getByText('Failed')).toBeInTheDocument();
    expect(row('august.csv').getByText('The first row must be the header')).toBeInTheDocument();
    expect(row('october.csv').getByText('Running')).toBeInTheDocument();
  });

  it('ACC-01 a member sees the history but can’t upload', async () => {
    setUp('member');
    renderApp('/orgs/org-1/imports');

    await screen.findByRole('heading', { name: 'History' });
    expect(screen.queryByRole('button', { name: 'Upload' })).not.toBeInTheDocument();
  });
});

describe('one import', () => {
  it('IMP-04 lists the rejected rows with their codes, and links the file through the API', async () => {
    setUp('member', {
      'GET /api/orgs/org-1/imports/september': { body: imported('september') },
      'GET /api/orgs/org-1/imports/september/errors': {
        body: {
          items: [
            {
              rowNumber: 7,
              code: 'UNKNOWN_PROJECT',
              message: 'No project with the code "NOPE-1"',
              externalId: 'T-6',
            },
            {
              rowNumber: 9,
              code: 'MISSING_EXTERNAL_ID',
              message: 'external_id is empty',
              externalId: '',
            },
          ],
          nextAfter: null,
        },
      },
    });
    renderApp('/orgs/org-1/imports/september');

    expect(await screen.findByText('UNKNOWN_PROJECT')).toBeInTheDocument();
    expect(screen.getByText('No project with the code "NOPE-1"')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download the file' })).toHaveAttribute(
      'href',
      '/api/orgs/org-1/imports/september/file',
    );
  });

  it('an import that doesn’t exist is not found', async () => {
    setUp('member', {
      'GET /api/orgs/org-1/imports/nope': { status: 404, body: { message: 'Not Found' } },
    });
    renderApp('/orgs/org-1/imports/nope');

    expect(await screen.findByRole('heading', { name: 'Import not found' })).toBeInTheDocument();
  });
});
