import { Link, useSearchParams } from 'react-router';
import { AuthLayout } from '@/components/auth-layout';

export function CheckEmailPage() {
  const [params] = useSearchParams();
  const email = params.get('email');

  return (
    <AuthLayout title="Check your email">
      <div className="space-y-4 text-sm">
        <p>
          We sent a link to {email ? <strong>{email}</strong> : 'your email address'}. Open it to
          confirm the address; you’ll be signed in. The link is valid for one hour.
        </p>
        <p className="text-muted-foreground">
          Confirmed already?{' '}
          <Link className="underline underline-offset-4" to="/sign-in">
            Sign in
          </Link>
        </p>
      </div>
    </AuthLayout>
  );
}
