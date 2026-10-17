import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { AuthLayout } from '@/components/auth-layout';
import { ErrorAlert } from '@/components/page-state';
import { Button } from '@/components/ui/button';
import { api, hasStatus, unwrap } from '@/lib/api';
import { organisationsQuery } from '@/lib/organisations';
import { useSession } from '@/lib/session';

/** The invitation link from the email. Signed-out visitors sign in or up first and come back here. */
export function AcceptInvitationPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const session = useSession();
  const email = session.data?.user.email;

  const accept = useMutation({
    mutationFn: () => unwrap(api.POST('/api/invitations/accept', { body: { token } })),
    onSuccess: async ({ organisationId }) => {
      await queryClient.invalidateQueries(organisationsQuery);
      await navigate(`/orgs/${organisationId}`, { replace: true });
    },
  });

  return (
    <AuthLayout title="Join an organisation">
      <div className="space-y-4 text-sm">
        {accept.isError ? (
          <AcceptError error={accept.error} email={email} />
        ) : (
          <p>
            You’ve been invited to an organisation in Project Budgets. Accept the invitation as{' '}
            <strong>{email}</strong>.
          </p>
        )}
        {!accept.isError && (
          <Button
            className="w-full"
            disabled={!token || accept.isPending}
            onClick={() => {
              accept.mutate();
            }}
          >
            Accept invitation
          </Button>
        )}
        <p className="text-center text-muted-foreground">
          <Link className="underline underline-offset-4" to="/">
            Go to my organisations
          </Link>
        </p>
      </div>
    </AuthLayout>
  );
}

function AcceptError({ error, email }: { error: Error; email: string | undefined }) {
  if (hasStatus(error, 404)) {
    // Unknown, or addressed to someone else: the API doesn't say which (INV-02).
    return (
      <p>
        This invitation doesn’t exist or is addressed to another email address. You’re signed in as{' '}
        <strong>{email}</strong>; sign in with the address the invitation was sent to.
      </p>
    );
  }
  if (hasStatus(error, 410)) {
    return <p>This invitation was used, has expired or was revoked. Ask for a new one.</p>;
  }
  if (hasStatus(error, 409)) {
    return <p>You’re already a member of this organisation.</p>;
  }
  return <ErrorAlert title="The invitation could not be accepted" error={error} />;
}
