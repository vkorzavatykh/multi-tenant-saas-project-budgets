import { Badge } from '@/components/ui/badge';
import type { Import } from '@/lib/imports';

const LABELS: Record<Import['status'], string> = {
  queued: 'Queued',
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
};

export function ImportStatus({ status }: { status: Import['status'] }) {
  return (
    <Badge
      variant={status === 'failed' ? 'destructive' : status === 'done' ? 'secondary' : 'outline'}
    >
      {LABELS[status]}
    </Badge>
  );
}
