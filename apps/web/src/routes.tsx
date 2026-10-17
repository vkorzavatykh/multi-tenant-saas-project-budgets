import { Outlet, type RouteObject } from 'react-router';
import { ConfirmProvider } from '@/components/confirm-dialog';
import { OrganisationLayout } from '@/components/organisation-layout';
import { PageMessage } from '@/components/page-state';
import { RequireSession } from '@/components/require-session';
import { AcceptInvitationPage } from '@/pages/accept-invitation';
import { AuditLogPage } from '@/pages/audit-log';
import { CheckEmailPage } from '@/pages/check-email';
import { ClientsPage } from '@/pages/clients';
import { CreateOrganisationPage } from '@/pages/create-organisation';
import { DashboardPage } from '@/pages/dashboard';
import { HomePage } from '@/pages/home';
import { ImportPage } from '@/pages/import';
import { ImportsPage } from '@/pages/imports';
import { MembersPage } from '@/pages/members';
import { NotFoundPage } from '@/pages/not-found';
import { PeoplePage } from '@/pages/people';
import { PersonPage } from '@/pages/person';
import { ProjectPage } from '@/pages/project';
import { ProjectsPage } from '@/pages/projects';
import { SettingsPage } from '@/pages/settings';
import { SignInPage } from '@/pages/sign-in';
import { SignUpPage } from '@/pages/sign-up';

/** The pages (architecture §9). Every path also works as a deep link: the edge serves index.html. */
export const routes: RouteObject[] = [
  {
    element: (
      <ConfirmProvider>
        <Outlet />
      </ConfirmProvider>
    ),
    errorElement: (
      <PageMessage title="Something went wrong">Reload the page to try again.</PageMessage>
    ),
    children: [
      { path: '/sign-in', element: <SignInPage /> },
      { path: '/sign-up', element: <SignUpPage /> },
      { path: '/check-email', element: <CheckEmailPage /> },
      {
        element: <RequireSession />,
        children: [
          { path: '/', element: <HomePage /> },
          { path: '/invitations/accept', element: <AcceptInvitationPage /> },
          { path: '/orgs/new', element: <CreateOrganisationPage /> },
          {
            path: '/orgs/:organisationId',
            element: <OrganisationLayout />,
            children: [
              { index: true, element: <DashboardPage /> },
              { path: 'projects', element: <ProjectsPage /> },
              { path: 'projects/:projectId', element: <ProjectPage /> },
              { path: 'clients', element: <ClientsPage /> },
              { path: 'people', element: <PeoplePage /> },
              { path: 'people/:personId', element: <PersonPage /> },
              { path: 'imports', element: <ImportsPage /> },
              { path: 'imports/:importId', element: <ImportPage /> },
              { path: 'members', element: <MembersPage /> },
              { path: 'audit-log', element: <AuditLogPage /> },
              { path: 'settings', element: <SettingsPage /> },
            ],
          },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];
