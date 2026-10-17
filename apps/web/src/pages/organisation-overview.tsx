import { useOutletContext } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { Organisation } from '@/lib/api';

/** The organisation's start page. The dashboard takes its place with P5-02. */
export function OrganisationOverviewPage() {
  const organisation = useOutletContext<Organisation>();

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1 className="text-lg">{organisation.name}</h1>
        </CardTitle>
        <CardDescription>
          You’re {organisation.role === 'admin' ? 'an' : 'a'}{' '}
          <Badge variant="secondary">{organisation.role}</Badge> here.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Currency</dt>
          <dd>{organisation.currency}</dd>
          <dt className="text-muted-foreground">Time zone</dt>
          <dd>{organisation.timeZone}</dd>
        </dl>
      </CardContent>
    </Card>
  );
}
