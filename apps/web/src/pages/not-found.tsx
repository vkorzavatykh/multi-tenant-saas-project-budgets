import { Link } from 'react-router';
import { PageMessage } from '@/components/page-state';

export function NotFoundPage() {
  return (
    <PageMessage title="Page not found">
      <Link className="underline underline-offset-4" to="/">
        Go to the start page
      </Link>
    </PageMessage>
  );
}
