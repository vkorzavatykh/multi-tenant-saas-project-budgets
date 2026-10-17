import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type SubmitEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { AuthLayout } from '@/components/auth-layout';
import { ErrorAlert } from '@/components/page-state';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { api, hasStatus, unwrap } from '@/lib/api';
import { slugFrom, textOf } from '@/lib/forms';
import { organisationsQuery } from '@/lib/organisations';

// The lists the API validates against, as the browser's Intl knows them.
const CURRENCIES = Intl.supportedValuesOf('currency');
const TIME_ZONES = ['UTC', ...Intl.supportedValuesOf('timeZone').filter((zone) => zone !== 'UTC')];

export function CreateOrganisationPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const organisations = useQuery(organisationsQuery);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState<string>();
  const browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const create = useMutation({
    mutationFn: (body: { name: string; slug: string; currency: string; timeZone: string }) =>
      unwrap(api.POST('/api/orgs', { body })),
    onSuccess: async (organisation) => {
      await queryClient.invalidateQueries(organisationsQuery);
      await navigate(`/orgs/${organisation.id}`);
    },
  });

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    create.mutate({
      name: name.trim(),
      slug: slug ?? slugFrom(name),
      currency: textOf(form, 'currency'),
      timeZone: textOf(form, 'timeZone'),
    });
  };

  return (
    <AuthLayout
      title="Create an organisation"
      description="You’ll be its owner. Invite your team afterwards."
    >
      <form onSubmit={submit}>
        <FieldGroup>
          {create.isError &&
            (hasStatus(create.error, 409) ? (
              <ErrorAlert
                title="That address is taken"
                error={new Error('Choose another short name.')}
              />
            ) : (
              <ErrorAlert title="The organisation could not be created" error={create.error} />
            ))}
          <Field>
            <FieldLabel htmlFor="name">Name</FieldLabel>
            <Input
              id="name"
              required
              maxLength={100}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="slug">Short name</FieldLabel>
            <Input
              id="slug"
              required
              minLength={3}
              maxLength={50}
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              value={slug ?? slugFrom(name)}
              onChange={(event) => {
                setSlug(event.target.value);
              }}
            />
            <FieldDescription>
              Lowercase letters, digits and hyphens. It can’t change later.
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="currency">Currency</FieldLabel>
            <NativeSelect id="currency" name="currency" defaultValue="EUR" className="w-full">
              {CURRENCIES.map((code) => (
                <NativeSelectOption key={code} value={code}>
                  {code}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldDescription>Fixed once the first rate exists.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="timeZone">Time zone</FieldLabel>
            <NativeSelect
              id="timeZone"
              name="timeZone"
              defaultValue={TIME_ZONES.includes(browserTimeZone) ? browserTimeZone : 'UTC'}
              className="w-full"
            >
              {TIME_ZONES.map((zone) => (
                <NativeSelectOption key={zone} value={zone}>
                  {zone}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldDescription>Decides what “today” means for the burn rate.</FieldDescription>
          </Field>
          <Button type="submit" disabled={create.isPending}>
            Create organisation
          </Button>
          {organisations.data && organisations.data.length > 0 && (
            <p className="text-center text-sm">
              <Link className="text-muted-foreground underline underline-offset-4" to="/">
                Cancel
              </Link>
            </p>
          )}
        </FieldGroup>
      </form>
    </AuthLayout>
  );
}
