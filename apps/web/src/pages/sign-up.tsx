import { useMutation } from '@tanstack/react-query';
import type { SubmitEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { AuthLayout } from '@/components/auth-layout';
import { ErrorAlert } from '@/components/page-state';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { authClient } from '@/lib/auth';
import { textOf } from '@/lib/forms';
import { safeNext, withNext } from '@/lib/navigation';

export function SignUpPage() {
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const navigate = useNavigate();

  const signUp = useMutation({
    mutationFn: async (input: { name: string; email: string; password: string }) => {
      // The link in the email confirms the address, signs the user in and returns here (`next`).
      const { error } = await authClient.signUp.email({ ...input, callbackURL: next });
      if (error) {
        throw new Error(error.message ?? 'Signing up failed');
      }
      return input.email;
    },
    onSuccess: async (email) => {
      await navigate(`/check-email?email=${encodeURIComponent(email)}`);
    },
  });

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    signUp.mutate({
      name: textOf(form, 'name').trim(),
      email: textOf(form, 'email').trim(),
      password: textOf(form, 'password'),
    });
  };

  return (
    <AuthLayout title="Create an account">
      <form onSubmit={submit}>
        <FieldGroup>
          {signUp.isError && <ErrorAlert title="Signing up failed" error={signUp.error} />}
          <Field>
            <FieldLabel htmlFor="name">Name</FieldLabel>
            <Input id="name" name="name" autoComplete="name" required maxLength={100} />
          </Field>
          <Field>
            <FieldLabel htmlFor="email">Email</FieldLabel>
            <Input id="email" name="email" type="email" autoComplete="email" required />
          </Field>
          <Field>
            <FieldLabel htmlFor="password">Password</FieldLabel>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              maxLength={128}
            />
            <FieldDescription>At least 8 characters.</FieldDescription>
          </Field>
          <Button type="submit" disabled={signUp.isPending}>
            Create account
          </Button>
          <p className="text-center text-sm text-muted-foreground">
            Already have an account?{' '}
            <Link className="underline underline-offset-4" to={withNext('/sign-in', next)}>
              Sign in
            </Link>
          </p>
        </FieldGroup>
      </form>
    </AuthLayout>
  );
}
