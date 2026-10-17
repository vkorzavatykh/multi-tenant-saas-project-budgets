import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type SubmitEvent, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { AuthLayout } from '@/components/auth-layout';
import { ErrorAlert } from '@/components/page-state';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { authClient } from '@/lib/auth';
import { textOf } from '@/lib/forms';
import { safeNext, withNext } from '@/lib/navigation';
import { sessionQuery } from '@/lib/session';

class SignInError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export function SignInPage() {
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');

  const signIn = useMutation({
    mutationFn: async (credentials: { email: string; password: string }) => {
      const { error } = await authClient.signIn.email(credentials);
      if (error) {
        throw new SignInError(error.message ?? 'Signing in failed', error.code);
      }
    },
    onSuccess: async () => {
      // The new session goes into the cache first: the page behind sign-in would otherwise still see
      // the signed-out answer and send the user straight back here.
      await queryClient.query({ ...sessionQuery, staleTime: 0 });
      await navigate(next, { replace: true });
    },
  });
  const resend = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.sendVerificationEmail({ email, callbackURL: next });
      if (error) {
        throw new Error(error.message ?? 'The link could not be sent');
      }
    },
  });

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    signIn.mutate({ email, password: textOf(form, 'password') });
  };
  const unverified =
    signIn.error instanceof SignInError && signIn.error.code === 'EMAIL_NOT_VERIFIED';

  return (
    <AuthLayout title="Sign in" description="Budgets and consumption for your projects.">
      <form onSubmit={submit}>
        <FieldGroup>
          {unverified ? (
            <Alert>
              <AlertDescription>
                Confirm your email address first: open the link we sent when you signed up.{' '}
                {resend.isSuccess ? (
                  'We sent a new link.'
                ) : (
                  <Button
                    type="button"
                    variant="link"
                    className="h-auto p-0"
                    disabled={resend.isPending}
                    onClick={() => {
                      resend.mutate();
                    }}
                  >
                    Send the link again
                  </Button>
                )}
              </AlertDescription>
            </Alert>
          ) : (
            signIn.isError && <ErrorAlert title="Signing in failed" error={signIn.error} />
          )}
          <Field>
            <FieldLabel htmlFor="email">Email</FieldLabel>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="password">Password</FieldLabel>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
          </Field>
          <Button type="submit" disabled={signIn.isPending}>
            Sign in
          </Button>
          <p className="text-center text-sm text-muted-foreground">
            New here?{' '}
            <Link className="underline underline-offset-4" to={withNext('/sign-up', next)}>
              Create an account
            </Link>
          </p>
        </FieldGroup>
      </form>
    </AuthLayout>
  );
}
