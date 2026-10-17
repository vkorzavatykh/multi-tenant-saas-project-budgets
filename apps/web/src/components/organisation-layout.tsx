import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { NavLink, Outlet, useNavigate, useParams } from 'react-router';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { hasStatus, type Organisation } from '@/lib/api';
import { authClient } from '@/lib/auth';
import {
  can,
  organisationQuery,
  organisationsQuery,
  rememberOrganisation,
} from '@/lib/organisations';
import { useSession } from '@/lib/session';
import { ErrorAlert, PageLoading, PageMessage } from './page-state';

const NEW_ORGANISATION = 'new';

/** The pages of one organisation: the header with the switcher and navigation, then the page. */
export function OrganisationLayout() {
  const { organisationId = '' } = useParams();
  const organisation = useQuery(organisationQuery(organisationId));

  useEffect(() => {
    if (organisation.data) {
      rememberOrganisation(organisation.data.id);
    }
  }, [organisation.data]);

  return (
    <div className="min-h-svh bg-muted/40">
      <Header current={organisation.data} />
      <main className="mx-auto max-w-5xl p-4 sm:p-6">
        {organisation.isPending ? (
          <PageLoading />
        ) : organisation.isError ? (
          hasStatus(organisation.error, 404) ? (
            // Not a member, or no such organisation: the API doesn't say which (TEN-01).
            <PageMessage title="Organisation not found">
              It doesn’t exist, or you aren’t a member of it.
            </PageMessage>
          ) : (
            <ErrorAlert title="The organisation could not be loaded" error={organisation.error} />
          )
        ) : (
          <Outlet context={organisation.data} />
        )}
      </main>
    </div>
  );
}

function Header({ current }: { current: Organisation | undefined }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const session = useSession();
  const organisations = useQuery(organisationsQuery);

  const signOut = async () => {
    await authClient.signOut();
    // Nothing of the previous user stays in the cache for the next one.
    queryClient.clear();
    await navigate('/sign-in', { replace: true });
  };

  return (
    <header className="border-b bg-background">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
        <span className="text-sm font-semibold tracking-tight">Project Budgets</span>
        <NativeSelect
          size="sm"
          aria-label="Organisation"
          value={current?.id ?? ''}
          onChange={(event) => {
            const value = event.target.value;
            void navigate(value === NEW_ORGANISATION ? '/orgs/new' : `/orgs/${value}`);
          }}
        >
          {!current && <NativeSelectOption value="">Choose an organisation</NativeSelectOption>}
          {organisations.data?.map((organisation) => (
            <NativeSelectOption key={organisation.id} value={organisation.id}>
              {organisation.name}
            </NativeSelectOption>
          ))}
          <NativeSelectOption value={NEW_ORGANISATION}>New organisation…</NativeSelectOption>
        </NativeSelect>
        {current && (
          <nav className="flex gap-4 text-sm" aria-label="Organisation">
            <HeaderLink to={`/orgs/${current.id}`} end>
              Dashboard
            </HeaderLink>
            <HeaderLink to={`/orgs/${current.id}/projects`}>Projects</HeaderLink>
            <HeaderLink to={`/orgs/${current.id}/clients`}>Clients</HeaderLink>
            <HeaderLink to={`/orgs/${current.id}/people`}>People</HeaderLink>
            <HeaderLink to={`/orgs/${current.id}/imports`}>Imports</HeaderLink>
            <HeaderLink to={`/orgs/${current.id}/members`}>Members</HeaderLink>
            {can(current, 'readAuditLog') && (
              <HeaderLink to={`/orgs/${current.id}/audit-log`}>Audit log</HeaderLink>
            )}
            {can(current, 'editSettings') && (
              <HeaderLink to={`/orgs/${current.id}/settings`}>Settings</HeaderLink>
            )}
          </nav>
        )}
        <div className="ml-auto flex items-center gap-3 text-sm">
          <span className="text-muted-foreground">{session.data?.user.email}</span>
          <Button variant="outline" size="sm" onClick={() => void signOut()}>
            Sign out
          </Button>
        </div>
      </div>
    </header>
  );
}

function HeaderLink({ to, end, children }: { to: string; end?: boolean; children: string }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn(
          'hover:text-foreground',
          isActive ? 'font-medium text-foreground' : 'text-muted-foreground',
        )
      }
    >
      {children}
    </NavLink>
  );
}
