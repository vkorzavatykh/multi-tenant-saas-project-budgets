import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type SubmitEvent, useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router';
import { ErrorAlert, PageLoading } from '@/components/page-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldLabel } from '@/components/ui/field';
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
import { api, type Organisation, type Role, type Schemas, unwrap } from '@/lib/api';
import { useConfirm } from '@/lib/confirm';
import { textOf } from '@/lib/forms';
import { can, organisationsQuery, rememberOrganisation } from '@/lib/organisations';
import { useSession } from '@/lib/session';

type Member = Schemas['MemberDto'];

const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

/** The roles a caller may give: only owners hand out the owner role (docs/domain.md §4). */
function assignableRoles(organisation: Organisation): Role[] {
  return can(organisation, 'manageOwners') ? ['owner', 'admin', 'member'] : ['admin', 'member'];
}

function membersQuery(organisationId: string) {
  return {
    queryKey: ['organisations', organisationId, 'members'],
    queryFn: () =>
      unwrap(
        api.GET('/api/orgs/{organisationId}/members', { params: { path: { organisationId } } }),
      ),
  };
}

function invitationsQuery(organisationId: string) {
  return {
    queryKey: ['organisations', organisationId, 'invitations'],
    queryFn: () =>
      unwrap(
        api.GET('/api/orgs/{organisationId}/invitations', { params: { path: { organisationId } } }),
      ),
  };
}

export function MembersPage() {
  const organisation = useOutletContext<Organisation>();

  return (
    <div className="space-y-6">
      <Members organisation={organisation} />
      {can(organisation, 'manageMembers') && <Invitations organisation={organisation} />}
    </div>
  );
}

function Members({ organisation }: { organisation: Organisation }) {
  const organisationId = organisation.id;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const session = useSession();
  const me = session.data?.user.id;
  const members = useQuery(membersQuery(organisationId));
  const path = { organisationId };
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: membersQuery(organisationId).queryKey });

  const changeRole = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: Role }) =>
      unwrap(
        api.PATCH('/api/orgs/{organisationId}/members/{userId}', {
          params: { path: { ...path, userId } },
          body: { role },
        }),
      ),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (userId: string) =>
      unwrap(
        api.DELETE('/api/orgs/{organisationId}/members/{userId}', {
          params: { path: { ...path, userId } },
        }),
      ),
    onSettled: refresh,
  });
  const leave = useMutation({
    mutationFn: () =>
      unwrap(api.DELETE('/api/orgs/{organisationId}/membership', { params: { path } })),
    onSuccess: async () => {
      rememberOrganisation(null);
      queryClient.removeQueries({ queryKey: ['organisations', organisationId] });
      await queryClient.invalidateQueries(organisationsQuery);
      await navigate('/', { replace: true });
    },
  });
  const failed = changeRole.error ?? remove.error ?? leave.error;

  const editable = (member: Member) =>
    can(organisation, 'manageMembers') &&
    member.userId !== me &&
    (member.role !== 'owner' || can(organisation, 'manageOwners'));

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1 className="text-lg">Members</h1>
        </CardTitle>
        <CardDescription>Who belongs to {organisation.name}, and what they may do.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {failed && <ErrorAlert title="That didn’t work" error={failed} />}
        {members.isPending ? (
          <PageLoading />
        ) : members.isError ? (
          <ErrorAlert title="The members could not be loaded" error={members.error} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Joined</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.data.map((member) => (
                <TableRow key={member.userId}>
                  <TableCell>
                    <div className="font-medium">{member.name}</div>
                    <div className="text-muted-foreground">{member.email}</div>
                  </TableCell>
                  <TableCell>
                    {editable(member) ? (
                      <NativeSelect
                        size="sm"
                        aria-label={`Role of ${member.name}`}
                        value={member.role}
                        disabled={changeRole.isPending}
                        onChange={(event) => {
                          changeRole.mutate({
                            userId: member.userId,
                            role: event.target.value as Role,
                          });
                        }}
                      >
                        {assignableRoles(organisation).map((role) => (
                          <NativeSelectOption key={role} value={role}>
                            {role}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    ) : (
                      <Badge variant={member.role === 'member' ? 'outline' : 'secondary'}>
                        {member.role}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>{date.format(new Date(member.joinedAt))}</TableCell>
                  <TableCell className="text-right">
                    {member.userId === me ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={leave.isPending}
                        onClick={() => {
                          void confirm({
                            title: `Leave ${organisation.name}?`,
                            description:
                              'You lose access to its projects at once. An owner or admin can invite you again.',
                            confirmLabel: 'Leave',
                            destructive: true,
                          }).then((confirmed) => {
                            if (confirmed) {
                              leave.mutate();
                            }
                          });
                        }}
                      >
                        Leave
                      </Button>
                    ) : (
                      editable(member) && (
                        <Button
                          variant="destructive"
                          size="sm"
                          disabled={remove.isPending}
                          onClick={() => {
                            void confirm({
                              title: `Remove ${member.name}?`,
                              description: `They lose access to ${organisation.name} at once.`,
                              confirmLabel: 'Remove',
                              destructive: true,
                            }).then((confirmed) => {
                              if (confirmed) {
                                remove.mutate(member.userId);
                              }
                            });
                          }}
                        >
                          Remove
                        </Button>
                      )
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function Invitations({ organisation }: { organisation: Organisation }) {
  const organisationId = organisation.id;
  const queryClient = useQueryClient();
  const invitations = useQuery(invitationsQuery(organisationId));
  const [email, setEmail] = useState('');
  const path = { organisationId };
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: invitationsQuery(organisationId).queryKey });

  const invite = useMutation({
    mutationFn: (body: { email: string; role: Role }) =>
      unwrap(api.POST('/api/orgs/{organisationId}/invitations', { params: { path }, body })),
    onSuccess: () => {
      setEmail('');
    },
    onSettled: refresh,
  });
  const revoke = useMutation({
    mutationFn: (invitationId: string) =>
      unwrap(
        api.DELETE('/api/orgs/{organisationId}/invitations/{invitationId}', {
          params: { path: { ...path, invitationId } },
        }),
      ),
    onSettled: refresh,
  });
  const failed = invite.error ?? revoke.error;

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    invite.mutate({ email: email.trim(), role: textOf(form, 'role') as Role });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="text-lg">Invitations</h2>
        </CardTitle>
        <CardDescription>
          We email a link that’s valid for 7 days. Inviting an address again replaces its open
          invitation.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {failed && <ErrorAlert title="That didn’t work" error={failed} />}
        <form className="flex flex-wrap items-end gap-3" onSubmit={submit}>
          <Field className="w-auto min-w-64 flex-1">
            <FieldLabel htmlFor="invite-email">Email</FieldLabel>
            <Input
              id="invite-email"
              type="email"
              required
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
              }}
            />
          </Field>
          <Field className="w-auto">
            <FieldLabel htmlFor="invite-role">Role</FieldLabel>
            <NativeSelect id="invite-role" name="role" defaultValue="member">
              {assignableRoles(organisation)
                .toReversed()
                .map((role) => (
                  <NativeSelectOption key={role} value={role}>
                    {role}
                  </NativeSelectOption>
                ))}
            </NativeSelect>
          </Field>
          <Button type="submit" disabled={invite.isPending}>
            Send invitation
          </Button>
        </form>
        {invitations.isPending ? (
          <PageLoading />
        ) : invitations.isError ? (
          <ErrorAlert title="The invitations could not be loaded" error={invitations.error} />
        ) : invitations.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">No open invitations.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invitations.data.map((invitation) => (
                <TableRow key={invitation.id}>
                  <TableCell>{invitation.email}</TableCell>
                  <TableCell>
                    <Badge variant="outline">{invitation.role}</Badge>
                  </TableCell>
                  <TableCell>{date.format(new Date(invitation.expiresAt))}</TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={revoke.isPending}
                      onClick={() => {
                        revoke.mutate(invitation.id);
                      }}
                    >
                      Revoke
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
