import type { RouteObject } from 'react-router';
import { OrganisationLayout } from '@/components/organisation-layout';
import { PageMessage } from '@/components/page-state';
import { RequireSession } from '@/components/require-session';
import { AcceptInvitationPage } from '@/pages/accept-invitation';
import { CheckEmailPage } from '@/pages/check-email';
import { CreateOrganisationPage } from '@/pages/create-organisation';
import { HomePage } from '@/pages/home';
import { MembersPage } from '@/pages/members';
import { NotFoundPage } from '@/pages/not-found';
import { OrganisationOverviewPage } from '@/pages/organisation-overview';
import { SignInPage } from '@/pages/sign-in';
import { SignUpPage } from '@/pages/sign-up';

/** The pages (architecture §9). Every path also works as a deep link: the edge serves index.html. */
export const routes: RouteObject[] = [
  {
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
              { index: true, element: <OrganisationOverviewPage /> },
              { path: 'members', element: <MembersPage /> },
            ],
          },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];
