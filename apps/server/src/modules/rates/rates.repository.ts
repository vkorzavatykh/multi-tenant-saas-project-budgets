import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { desc, eq, rates } from '@project-budgets/db';
import { isUniqueViolation } from '../database/postgres-errors.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import type { RateDto } from './rates.dto.js';

/** RATE-01: a scope already has a rate starting on that date. */
export class SameStartDateError extends Error {
  constructor() {
    super('A rate in this scope already starts on that date');
  }
}

const columns = {
  id: rates.id,
  personId: rates.personId,
  projectId: rates.projectId,
  rate: rates.rate,
  effectiveFrom: rates.effectiveFrom,
};

function rethrow(error: unknown): never {
  throw isUniqueViolation(error, 'rates_scope_effective_from_unique')
    ? new SameStartDateError()
    : error;
}

/** The current organisation's rates. RLS limits every query to it. */
@Injectable()
export class RatesRepository {
  constructor(private readonly context: TenantContext) {}

  private get tx() {
    return this.context.current.transaction;
  }

  /** A person's default and project rates, newest start first. */
  listForPerson(personId: string): Promise<RateDto[]> {
    return this.tx
      .select(columns)
      .from(rates)
      .where(eq(rates.personId, personId))
      .orderBy(desc(rates.effectiveFrom), rates.projectId);
  }

  /** The rates set for one project, overriding the people's default rates there (RATE-02). */
  listForProject(projectId: string): Promise<RateDto[]> {
    return this.tx
      .select(columns)
      .from(rates)
      .where(eq(rates.projectId, projectId))
      .orderBy(rates.personId, desc(rates.effectiveFrom));
  }

  async find(id: string): Promise<RateDto | undefined> {
    const [rate] = await this.tx.select(columns).from(rates).where(eq(rates.id, id));
    return rate;
  }

  async create(input: Omit<RateDto, 'id'>): Promise<RateDto> {
    const { organisationId } = this.context.current;
    try {
      const [rate] = await this.tx
        .insert(rates)
        .values({ id: randomUUID(), organisationId, ...input })
        .returning(columns);
      if (!rate) {
        throw new Error('The rate wasn’t written');
      }
      return rate;
    } catch (error) {
      rethrow(error);
    }
  }

  async update(
    id: string,
    changes: Partial<Pick<RateDto, 'rate' | 'effectiveFrom'>>,
  ): Promise<RateDto | undefined> {
    if (Object.keys(changes).length === 0) {
      return this.find(id);
    }
    try {
      const [rate] = await this.tx
        .update(rates)
        .set(changes)
        .where(eq(rates.id, id))
        .returning(columns);
      return rate;
    } catch (error) {
      rethrow(error);
    }
  }

  async remove(id: string): Promise<RateDto | undefined> {
    const [rate] = await this.tx.delete(rates).where(eq(rates.id, id)).returning(columns);
    return rate;
  }
}
