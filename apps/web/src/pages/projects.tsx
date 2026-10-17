import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SubmitEvent } from 'react';
import { Link, useNavigate, useOutletContext, useSearchParams } from 'react-router';
import { ErrorAlert, PageLoading } from '@/components/page-state';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api, type Organisation, unwrap } from '@/lib/api';
import { billingQuery } from '@/lib/billing';
import { clientsQuery, organisationKey, projectsQuery } from '@/lib/catalog';
import { money } from '@/lib/format';
import { textOf } from '@/lib/forms';
import { can } from '@/lib/organisations';
import { AMOUNT, CODE } from '@/lib/patterns';

const FILTERS = [
  { value: 'active', label: 'Active' },
  { value: 'archived', label: 'Archived' },
  { value: 'all', label: 'All' },
] as const;

export function ProjectsPage() {
  const organisation = useOutletContext<Organisation>();
  const [params, setParams] = useSearchParams();
  const filter = FILTERS.find((f) => f.value === params.get('status'))?.value ?? 'active';
  const projects = useQuery(projectsQuery(organisation.id, filter === 'all' ? undefined : filter));
  const clients = useQuery(clientsQuery(organisation.id));
  const clientName = new Map(clients.data?.map((client) => [client.id, client.name]));

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>
            <h1 className="text-lg">Projects</h1>
          </CardTitle>
          <CardDescription>Each project has a client and a budget.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <nav className="flex gap-2" aria-label="Project status">
            {FILTERS.map((option) => (
              <Button
                key={option.value}
                size="sm"
                variant={option.value === filter ? 'secondary' : 'ghost'}
                aria-current={option.value === filter ? 'page' : undefined}
                onClick={() => {
                  setParams(option.value === 'active' ? {} : { status: option.value });
                }}
              >
                {option.label}
              </Button>
            ))}
          </nav>
          {projects.isPending ? (
            <PageLoading />
          ) : projects.isError ? (
            <ErrorAlert title="The projects could not be loaded" error={projects.error} />
          ) : projects.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">No projects here.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Client</TableHead>
                  <TableHead className="text-right">Budget</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {projects.data.map((project) => (
                  <TableRow key={project.id}>
                    <TableCell className="font-medium">
                      <Link
                        className="hover:underline"
                        to={`/orgs/${organisation.id}/projects/${project.id}`}
                      >
                        {project.code}
                      </Link>
                    </TableCell>
                    <TableCell>{project.name}</TableCell>
                    <TableCell>{clientName.get(project.clientId)}</TableCell>
                    <TableCell className="text-right">
                      {money(project.budgetAmount, organisation.currency)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={project.status === 'active' ? 'secondary' : 'outline'}>
                        {project.status}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      {can(organisation, 'manageCatalog') && <NewProject organisation={organisation} />}
    </div>
  );
}

function NewProject({ organisation }: { organisation: Organisation }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const clients = useQuery(clientsQuery(organisation.id));
  // The plan's limit (BIL-05): the API refuses a project over it; the page says so beforehand.
  const billing = useQuery(billingQuery(organisation.id));
  const usage = billing.data;
  const full =
    usage !== undefined &&
    usage.projectLimit !== null &&
    usage.activeProjects >= usage.projectLimit;

  const create = useMutation({
    mutationFn: (body: { clientId: string; code: string; name: string; budgetAmount: string }) =>
      unwrap(
        api.POST('/api/orgs/{organisationId}/projects', {
          params: { path: { organisationId: organisation.id } },
          body,
        }),
      ),
    onSuccess: async (project) => {
      await queryClient.invalidateQueries({ queryKey: organisationKey(organisation.id) });
      await navigate(`/orgs/${organisation.id}/projects/${project.id}`);
    },
  });

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    create.mutate({
      clientId: textOf(form, 'clientId'),
      code: textOf(form, 'code').trim().toUpperCase(),
      name: textOf(form, 'name').trim(),
      budgetAmount: textOf(form, 'budgetAmount').trim(),
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="text-lg">New project</h2>
        </CardTitle>
        {usage?.projectLimit != null && (
          <CardDescription>
            Free plan: {usage.activeProjects} of {usage.projectLimit} active projects. Archived
            projects don’t count.
          </CardDescription>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {full && (
          <Alert>
            <AlertTitle>The free plan’s projects are all in use</AlertTitle>
            <AlertDescription>
              <p>
                Archive a project, or upgrade to Pro for no limit. Nothing over the limit is lost:
                existing projects keep working.
              </p>
              {can(organisation, 'manageBilling') ? (
                <Link
                  className="underline underline-offset-4"
                  to={`/orgs/${organisation.id}/settings`}
                >
                  Plan and billing
                </Link>
              ) : (
                <p>An owner can upgrade in Settings.</p>
              )}
            </AlertDescription>
          </Alert>
        )}
        {clients.data?.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            A project belongs to a client.{' '}
            <Link className="underline underline-offset-4" to={`/orgs/${organisation.id}/clients`}>
              Add a client first
            </Link>
            .
          </p>
        ) : (
          <form className="grid gap-4 sm:grid-cols-2" onSubmit={submit}>
            {create.isError && (
              <div className="sm:col-span-2">
                <ErrorAlert title="The project could not be created" error={create.error} />
              </div>
            )}
            <Field>
              <FieldLabel htmlFor="project-client">Client</FieldLabel>
              <NativeSelect id="project-client" name="clientId" required className="w-full">
                {clients.data?.map((client) => (
                  <NativeSelectOption key={client.id} value={client.id}>
                    {client.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="project-code">Code</FieldLabel>
              <Input id="project-code" name="code" required pattern={CODE} placeholder="WEB-01" />
              <FieldDescription>The CSV import refers to the project by it.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="project-name">Name</FieldLabel>
              <Input id="project-name" name="name" required maxLength={200} />
            </Field>
            <Field>
              <FieldLabel htmlFor="project-budget">Budget ({organisation.currency})</FieldLabel>
              <Input
                id="project-budget"
                name="budgetAmount"
                required
                inputMode="decimal"
                pattern={AMOUNT}
                placeholder="10000.00"
              />
            </Field>
            <div className="sm:col-span-2">
              <Button type="submit" disabled={create.isPending || full}>
                Create project
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
