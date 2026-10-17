import { Injectable } from '@nestjs/common';
import {
  alerts,
  and,
  desc,
  eq,
  isNotNull,
  isNull,
  projects,
  projectTotals,
  sql,
  users,
} from '@project-budgets/db';
import { TenantContext } from '../tenancy/tenant-context.js';

export interface AlertRow {
  id: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  projectArchived: boolean;
  threshold: number;
  raisedAt: Date;
  resolvedAt: Date | null;
  acknowledgedAt: Date | null;
  acknowledgedById: string | null;
  acknowledgedByName: string | null;
  consumedAmount: string;
  budgetAmount: string;
  unvaluedHours: string;
}

/** The current organisation's alerts with their projects' figures. RLS limits every query to it. */
@Injectable()
export class AlertsRepository {
  constructor(private readonly context: TenantContext) {}

  private get tx() {
    return this.context.current.transaction;
  }

  list(status: 'open' | 'resolved' | 'all'): Promise<AlertRow[]> {
    return this.select()
      .where(
        status === 'open'
          ? isNull(alerts.resolvedAt)
          : status === 'resolved'
            ? isNotNull(alerts.resolvedAt)
            : undefined,
      )
      .orderBy(desc(alerts.raisedAt), desc(alerts.threshold));
  }

  async find(id: string): Promise<AlertRow | undefined> {
    const [row] = await this.select().where(eq(alerts.id, id));
    return row;
  }

  /** Records the first acknowledgement; a later one changes nothing (ALR-04). */
  async acknowledge(id: string): Promise<boolean> {
    const rows = await this.tx
      .update(alerts)
      .set({ acknowledgedAt: new Date(), acknowledgedBy: this.context.current.userId })
      .where(and(eq(alerts.id, id), isNull(alerts.acknowledgedAt)))
      .returning({ id: alerts.id });
    return rows.length > 0;
  }

  private select() {
    return this.tx
      .select({
        id: alerts.id,
        projectId: alerts.projectId,
        projectCode: projects.code,
        projectName: projects.name,
        projectArchived: sql<boolean>`${projects.status} = 'archived'`,
        threshold: alerts.threshold,
        raisedAt: alerts.raisedAt,
        resolvedAt: alerts.resolvedAt,
        acknowledgedAt: alerts.acknowledgedAt,
        acknowledgedById: alerts.acknowledgedBy,
        acknowledgedByName: users.name,
        consumedAmount: sql<string>`coalesce(${projectTotals.consumedAmount}, 0)`,
        budgetAmount: projects.budgetAmount,
        unvaluedHours: sql<string>`coalesce(${projectTotals.unvaluedHours}, 0)`,
      })
      .from(alerts)
      .innerJoin(projects, eq(projects.id, alerts.projectId))
      .leftJoin(projectTotals, eq(projectTotals.projectId, alerts.projectId))
      .leftJoin(users, eq(users.id, alerts.acknowledgedBy));
  }
}
