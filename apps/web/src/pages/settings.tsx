import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { SubmitEvent } from 'react';
import { useOutletContext } from 'react-router';
import { BillingCard } from '@/components/billing-card';
import { ErrorAlert, PageMessage } from '@/components/page-state';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { api, hasStatus, type Organisation, unwrap } from '@/lib/api';
import { textOf } from '@/lib/forms';
import { can } from '@/lib/organisations';
import { CURRENCIES, TIME_ZONES } from '@/lib/settings';

/** The organisation's settings, which only owners change (docs/domain.md §4). */
export function SettingsPage() {
  const organisation = useOutletContext<Organisation>();

  // The API refuses everyone else (ACC-01); the page says so instead of offering a form.
  if (!can(organisation, 'editSettings')) {
    return (
      <PageMessage title="Settings">
        Only owners can change the organisation’s settings.
      </PageMessage>
    );
  }
  return (
    <div className="space-y-6">
      <SettingsForm organisation={organisation} />
      {can(organisation, 'manageBilling') && <BillingCard organisation={organisation} />}
    </div>
  );
}

function SettingsForm({ organisation }: { organisation: Organisation }) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (body: { name: string; currency: string; timeZone: string }) =>
      unwrap(
        api.PATCH('/api/orgs/{organisationId}', {
          params: { path: { organisationId: organisation.id } },
          body,
        }),
      ),
    // The switcher shows the name and the dashboard's "today" follows the time zone: refresh all.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['organisations'] }),
  });

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    save.mutate({
      name: textOf(form, 'name').trim(),
      currency: textOf(form, 'currency'),
      timeZone: textOf(form, 'timeZone'),
    });
  };

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>
          <h1 className="text-lg">Settings</h1>
        </CardTitle>
        <CardDescription>Changes are recorded in the audit log.</CardDescription>
      </CardHeader>
      <CardContent>
        <form key={JSON.stringify(organisation)} onSubmit={submit}>
          <FieldGroup>
            {save.isError &&
              (hasStatus(save.error, 409) ? (
                <ErrorAlert
                  title="The currency can’t change any more"
                  error={
                    new Error(
                      'The organisation has rates, and their amounts are in the current currency. Keep it, or start a new organisation for another currency.',
                    )
                  }
                />
              ) : (
                <ErrorAlert title="The settings could not be saved" error={save.error} />
              ))}
            {save.isSuccess && <p className="text-sm text-muted-foreground">Saved.</p>}
            <Field>
              <FieldLabel htmlFor="settings-name">Name</FieldLabel>
              <Input
                id="settings-name"
                name="name"
                required
                maxLength={100}
                defaultValue={organisation.name}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="settings-slug">Short name</FieldLabel>
              <Input id="settings-slug" value={organisation.slug} readOnly disabled />
              <FieldDescription>
                Set when the organisation was created; it doesn’t change.
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="settings-currency">Currency</FieldLabel>
              <NativeSelect
                id="settings-currency"
                name="currency"
                defaultValue={organisation.currency}
                className="w-full"
              >
                {CURRENCIES.map((code) => (
                  <NativeSelectOption key={code} value={code}>
                    {code}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <FieldDescription>Fixed once the first rate exists.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="settings-time-zone">Time zone</FieldLabel>
              <NativeSelect
                id="settings-time-zone"
                name="timeZone"
                defaultValue={organisation.timeZone}
                className="w-full"
              >
                {TIME_ZONES.map((zone) => (
                  <NativeSelectOption key={zone} value={zone}>
                    {zone}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <FieldDescription>
                Decides what “today” means for the burn rate (CALC-04).
              </FieldDescription>
            </Field>
            <div>
              <Button type="submit" disabled={save.isPending}>
                Save settings
              </Button>
            </div>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}
