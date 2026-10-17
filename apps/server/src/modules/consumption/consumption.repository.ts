import { Injectable } from '@nestjs/common';
import {
  and,
  clients,
  desc,
  eq,
  organisations,
  people,
  projects,
  projectTotals,
  rates,
  sql,
  timeEntries,
} from '@project-budgets/db';
import { TenantContext } from '../tenancy/tenant-context.js';

/** A project with its stored totals (ADR-012) and the valued amount of the burn-rate window. */
export interface ConsumptionRow {
  id: string;
  code: string;
  name: string;
  clientId: string;
  clientName: string;
  budgetAmount: string;
  consumedAmount: string;
  consumedHours: string;
  unvaluedHours: string;
  windowAmount: string;
  recalculating: boolean;
}

/** Inclusive dates, YYYY-MM-DD. */
export interface DateRange {
  from: string;
  to: string;
}

/** Where a page of entries ends: entries are ordered by work date, then ID, both descending. */
export interface EntryPosition {
  workDate: string;
  id: string;
}

export interface EntryRow extends EntryPosition {
  personId: string;
  personName: string;
  hours: string;
  description: string;
  rate: string | null;
  valuedAmount: string | null;
}

/** The read side of consumption, from the stored valuation. RLS limits every query to the tenant. */
@Injectable()
export class ConsumptionRepository {
  constructor(private readonly context: TenantContext) {}

  private get tx() {
    return this.context.current.transaction;
  }

  async timeZone(): Promise<string> {
    const [organisation] = await this.tx
      .select({ timeZone: organisations.timeZone })
      .from(organisations)
      .where(eq(organisations.id, this.context.current.organisationId));
    if (!organisation) {
      throw new Error('The current organisation is missing');
    }
    return organisation.timeZone;
  }

  /** The active projects, or the one project given, by code. */
  projects(
    window: DateRange,
    which: { status: 'active' } | { projectId: string },
  ): Promise<ConsumptionRow[]> {
    // Every project gets its totals row when it's created; a missing one would mean nothing is valued.
    return this.tx
      .select({
        id: projects.id,
        code: projects.code,
        name: projects.name,
        clientId: projects.clientId,
        clientName: clients.name,
        budgetAmount: projects.budgetAmount,
        consumedAmount: sql<string>`coalesce(${projectTotals.consumedAmount}, 0)`,
        consumedHours: sql<string>`coalesce(${projectTotals.consumedHours}, 0)`,
        unvaluedHours: sql<string>`coalesce(${projectTotals.unvaluedHours}, 0)`,
        recalculating: sql<boolean>`${projectTotals.staleSince} is not null`,
        // CALC-04: computed at read time from the stored amounts (ADR-012).
        windowAmount: sql<string>`coalesce((
          select sum(e.valued_amount) from app.time_entries e
          where e.project_id = ${projects.id}
            and e.work_date between ${window.from} and ${window.to}), 0)`,
      })
      .from(projects)
      .innerJoin(clients, eq(clients.id, projects.clientId))
      .leftJoin(projectTotals, eq(projectTotals.projectId, projects.id))
      .where(
        'projectId' in which ? eq(projects.id, which.projectId) : eq(projects.status, which.status),
      )
      .orderBy(projects.code);
  }

  /** Valued amount and hours per week (Monday to Sunday) that has entries, oldest first. */
  weeks(
    projectId: string,
  ): Promise<{ weekStart: string; consumedAmount: string; hours: string }[]> {
    const weekStart = sql<string>`to_char(date_trunc('week', ${timeEntries.workDate}::timestamp), 'YYYY-MM-DD')`;
    return this.tx
      .select({
        weekStart,
        consumedAmount: sql<string>`coalesce(sum(${timeEntries.valuedAmount}), 0)`,
        hours: sql<string>`sum(${timeEntries.hours})`,
      })
      .from(timeEntries)
      .where(eq(timeEntries.projectId, projectId))
      .groupBy(weekStart)
      .orderBy(weekStart);
  }

  /** Up to `limit` of the project's entries after the position, newest work date first. */
  entries(projectId: string, limit: number, after?: EntryPosition): Promise<EntryRow[]> {
    return this.tx
      .select({
        id: timeEntries.id,
        workDate: timeEntries.workDate,
        personId: timeEntries.personId,
        personName: people.name,
        hours: timeEntries.hours,
        description: timeEntries.description,
        rate: rates.rate,
        valuedAmount: timeEntries.valuedAmount,
      })
      .from(timeEntries)
      .innerJoin(people, eq(people.id, timeEntries.personId))
      .leftJoin(rates, eq(rates.id, timeEntries.rateId))
      .where(
        and(
          eq(timeEntries.projectId, projectId),
          after
            ? sql`(${timeEntries.workDate}, ${timeEntries.id}) < (${after.workDate}::date, ${after.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(timeEntries.workDate), desc(timeEntries.id))
      .limit(limit);
  }
}
