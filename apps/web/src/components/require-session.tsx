import { Navigate, Outlet, useLocation } from 'react-router';
import { withNext } from '@/lib/navigation';
import { useSession } from '@/lib/session';
import { ErrorAlert, PageLoading } from './page-state';

/** The signed-in part of the app. Anyone else goes to sign in and comes back here afterwards. */
export function RequireSession() {
  const session = useSession();
  const location = useLocation();

  if (session.isPending) {
    return <PageLoading />;
  }
  if (session.isError) {
    return (
      <div className="p-6">
        <ErrorAlert title="The session could not be checked" error={session.error} />
      </div>
    );
  }
  if (!session.data) {
    return <Navigate replace to={withNext('/sign-in', location.pathname + location.search)} />;
  }
  return <Outlet />;
}
