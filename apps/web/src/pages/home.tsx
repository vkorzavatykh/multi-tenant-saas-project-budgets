import { useQuery } from '@tanstack/react-query';
import { Navigate } from 'react-router';
import { ErrorAlert, PageLoading } from '@/components/page-state';
import { lastOrganisation, organisationsQuery } from '@/lib/organisations';

/** The start page: the organisation used last, the first one, or creating one. */
export function HomePage() {
  const organisations = useQuery(organisationsQuery);

  if (organisations.isPending) {
    return <PageLoading />;
  }
  if (organisations.isError) {
    return (
      <div className="p-6">
        <ErrorAlert title="Your organisations could not be loaded" error={organisations.error} />
      </div>
    );
  }
  const last = lastOrganisation();
  const target =
    organisations.data.find((organisation) => organisation.id === last) ?? organisations.data[0];
  return <Navigate replace to={target ? `/orgs/${target.id}` : '/orgs/new'} />;
}
