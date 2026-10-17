import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { eq, memberships, organisations, rates, setTenantContext } from '@project-budgets/db';
import { isUniqueViolation } from '../database/postgres-errors.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import type {
  CreateOrganisationDto,
  OrganisationDto,
  UpdateOrganisationDto,
} from './organisations.dto.js';

/** An organisation with the caller's role; the service adds what the role permits. */
export type OrganisationRow = Omit<OrganisationDto, 'permissions'>;

export class SlugTakenError extends Error {
  constructor() {
    super('The slug is taken');
  }
}

const columns = {
  id: organisations.id,
  name: organisations.name,
  slug: organisations.slug,
  currency: organisations.currency,
  timeZone: organisations.timeZone,
};

@Injectable()
export class OrganisationsRepository {
  constructor(private readonly context: TenantContext) {}

  /** Creates an organisation with the current user as its owner. */
  async create(input: CreateOrganisationDto): Promise<OrganisationRow> {
    const { transaction, userId, userEmail } = this.context.user;
    const id = randomUUID();
    // The new organisation becomes the tenant context first: its row and the owner's membership are
    // then written through the same policies as any tenant's (docs/security.md §4).
    await setTenantContext(transaction, { userId, userEmail, organisationId: id });
    try {
      const [created] = await transaction
        .insert(organisations)
        .values({
          id,
          name: input.name,
          slug: input.slug,
          currency: input.currency,
          timeZone: input.timeZone,
        })
        .returning(columns);
      await transaction.insert(memberships).values({ organisationId: id, userId, role: 'owner' });
      if (!created) {
        throw new Error('The organisation wasn’t created');
      }
      return { ...created, role: 'owner' };
    } catch (error) {
      throw isUniqueViolation(error, 'organisations_slug_unique') ? new SlugTakenError() : error;
    }
  }

  /** The organisations the current user belongs to, with their role in each. */
  listMine(): Promise<OrganisationRow[]> {
    const { transaction, userId } = this.context.user;
    return transaction
      .select({ ...columns, role: memberships.role })
      .from(organisations)
      .innerJoin(memberships, eq(memberships.organisationId, organisations.id))
      .where(eq(memberships.userId, userId))
      .orderBy(organisations.name);
  }

  /** The current tenant, with the caller's role. */
  async current(): Promise<OrganisationRow> {
    const { transaction, organisationId, role } = this.context.current;
    const [organisation] = await transaction
      .select(columns)
      .from(organisations)
      .where(eq(organisations.id, organisationId));
    if (!organisation) {
      throw new Error('The current organisation isn’t visible');
    }
    return { ...organisation, role };
  }

  /**
   * Whether the organisation has any rate: from then on its currency is fixed (domain §4). A deleted rate
   * counts until its recalculation removes it, since entries still carry amounts it gave them.
   */
  async hasRates(): Promise<boolean> {
    const rows = await this.context.current.transaction
      .select({ id: rates.id })
      .from(rates)
      .limit(1);
    return rows.length > 0;
  }

  async update(changes: UpdateOrganisationDto): Promise<OrganisationRow> {
    const { transaction, organisationId } = this.context.current;
    const set = Object.fromEntries(
      Object.entries({
        name: changes.name,
        currency: changes.currency,
        timeZone: changes.timeZone,
      }).filter(([, value]) => value !== undefined),
    );
    if (Object.keys(set).length > 0) {
      await transaction.update(organisations).set(set).where(eq(organisations.id, organisationId));
    }
    return this.current();
  }
}
