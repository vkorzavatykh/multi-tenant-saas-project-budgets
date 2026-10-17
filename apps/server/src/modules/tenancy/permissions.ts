import type { membershipRole } from '@project-budgets/db';

export type Role = (typeof membershipRole.enumValues)[number];

/** Who may do what in an organisation: the matrix in docs/domain.md §4, enforced by the API (ACC-01). */
export const PERMISSIONS = {
  view: ['owner', 'admin', 'member'],
  requestExplanation: ['owner', 'admin', 'member'],
  manageCatalog: ['owner', 'admin'],
  uploadImports: ['owner', 'admin'],
  acknowledgeAlerts: ['owner', 'admin'],
  manageMembers: ['owner', 'admin'],
  manageOwners: ['owner'],
  manageBilling: ['owner'],
  readAuditLog: ['owner', 'admin'],
  editSettings: ['owner'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function isAllowed(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}

/** Everything a role may do, for the UI to hide the rest (ACC-01: the API still checks each call). */
export function permissionsOf(role: Role): Permission[] {
  return (Object.keys(PERMISSIONS) as Permission[]).filter((permission) =>
    isAllowed(role, permission),
  );
}
