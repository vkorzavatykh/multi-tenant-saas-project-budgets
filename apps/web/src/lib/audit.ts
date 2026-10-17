import type { Schemas } from './api';
import { statusLabel } from './billing';
import { day, money } from './format';

type AuditEntry = Schemas['AuditEntryDto'];

/** Names for the IDs an entry refers to, from the organisation's current lists. */
export interface AuditNames {
  person: (id: string) => string | undefined;
  project: (id: string) => string | undefined;
  client: (id: string) => string | undefined;
}

interface Change {
  from: unknown;
  to: unknown;
}

const FIELD_NAMES: Record<string, string> = {
  name: 'name',
  currency: 'currency',
  timeZone: 'time zone',
  clientId: 'client',
  code: 'code',
  budgetAmount: 'budget',
  rate: 'rate',
  effectiveFrom: 'start date',
};

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function isChange(value: unknown): value is Change {
  return typeof value === 'object' && value !== null && 'from' in value && 'to' in value;
}

/**
 * One audit entry as a sentence, such as "Changed project WEB-01: budget from €10,000.00 to €15,000.50".
 * The entry's data is what the API recorded at the time (AUD-01); names that aren't in it come from the
 * organisation's current lists. An action this page doesn't know shows as its name.
 */
export function describeEntry(entry: AuditEntry, names: AuditNames, currency: string): string {
  const data = entry.data;
  const value = (field: string, raw: unknown): string => {
    const shown = text(raw);
    if (field === 'budgetAmount' || field === 'rate') {
      return shown ? money(shown, currency) : '—';
    }
    if (field === 'effectiveFrom') {
      return shown ? day(shown) : '—';
    }
    if (field === 'clientId') {
      return names.client(shown) ?? 'another client';
    }
    return `“${shown}”`;
  };
  const changes = (fields: string[]) =>
    fields
      .filter((field) => isChange(data[field]))
      .map((field) => {
        const change = data[field] as Change;
        return `${FIELD_NAMES[field] ?? field} from ${value(field, change.from)} to ${value(field, change.to)}`;
      })
      .join('; ');
  const project = names.project(entry.entityId ?? '') ?? (text(data.code) || 'a project');
  const rateOwner = () => {
    const person = names.person(text(data.personId)) ?? 'someone';
    const projectId = text(data.projectId);
    return projectId
      ? `${person}’s rate on ${names.project(projectId) ?? 'a project'}`
      : `${person}’s default rate`;
  };

  switch (entry.action) {
    case 'organisation.created':
      return `Created the organisation ${value('name', data.name)}`;
    case 'organisation.updated':
      return `Changed the organisation’s ${changes(['name', 'currency', 'timeZone'])}`;
    case 'membership.role_changed':
      return `Changed ${text(data.email)}’s role from ${text(data.from)} to ${text(data.to)}`;
    case 'membership.removed':
      return `Removed ${text(data.email)} (${text(data.role)})`;
    case 'membership.left':
      return `Left the organisation (was ${text(data.role)})`;
    case 'invitation.sent':
      return `Invited ${text(data.email)} as ${text(data.role)}`;
    case 'invitation.revoked':
      return `Revoked the invitation for ${text(data.email)}`;
    case 'invitation.accepted':
      return `${text(data.email)} accepted the invitation as ${text(data.role)}`;
    case 'project.created':
      return `Created project ${text(data.code)} ${value('name', data.name)} with a budget of ${value('budgetAmount', data.budgetAmount)}`;
    case 'project.updated':
      return `Changed project ${project}: ${changes(['code', 'name', 'clientId', 'budgetAmount'])}`;
    case 'project.archived':
      return `Archived project ${text(data.code)}`;
    case 'project.reactivated':
      return `Reactivated project ${text(data.code)}`;
    case 'rate.created':
      return `Added ${rateOwner()} of ${value('rate', data.rate)} from ${value('effectiveFrom', data.effectiveFrom)}`;
    case 'rate.updated':
      return `Changed ${rateOwner()}: ${changes(['rate', 'effectiveFrom'])}`;
    case 'alert.acknowledged':
      return `Acknowledged the ${String(data.threshold)}% budget alert on ${
        names.project(text(data.projectId)) ?? 'a project'
      }`;
    case 'import.uploaded':
      return `Uploaded ${text(data.fileName)} (${String(data.rowCount)} rows, source ${text(data.source)})`;
    case 'subscription.changed':
      return subscriptionChange(data);
    case 'rate.deleted':
      return `Deleted ${rateOwner()} of ${value('rate', data.rate)} from ${value('effectiveFrom', data.effectiveFrom)}`;
    default:
      return entry.action;
  }
}

/** A change Stripe made to the subscription, as the billing worker recorded it (BIL-02). */
function subscriptionChange(data: Record<string, unknown>): string {
  const status = text(data.status);
  const previous = text(data.previousStatus);
  const on = (value: unknown) => day(text(value).slice(0, 10));
  if (!previous) {
    return `Stripe: the Pro subscription started, ${statusLabel(status)}`;
  }
  if (status !== previous) {
    return `Stripe: the subscription is now ${statusLabel(status)} (was ${statusLabel(previous)})`;
  }
  if (text(data.cancelAt) && !text(data.previousCancelAt)) {
    return `Stripe: the subscription was cancelled; it ends on ${on(data.cancelAt)}`;
  }
  if (!text(data.cancelAt) && text(data.previousCancelAt)) {
    return 'Stripe: the subscription’s cancellation was withdrawn';
  }
  if (text(data.currentPeriodEnd) && data.currentPeriodEnd !== data.previousPeriodEnd) {
    return `Stripe: the subscription renewed; the period now ends on ${on(data.currentPeriodEnd)}`;
  }
  return 'Stripe: the subscription changed';
}
