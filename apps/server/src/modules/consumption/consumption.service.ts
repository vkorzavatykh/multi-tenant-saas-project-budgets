import { Injectable, NotFoundException } from '@nestjs/common';
import Big from 'big.js';
import { CatalogRepository } from '../catalog/catalog.repository.js';
import {
  burnRatePerWeek,
  burnRateWindowStart,
  consumedPercent,
  roundForDisplay,
  roundPercentForDisplay,
  runwayWeeks,
  todayIn,
} from '../valuation/valuation.js';
import { Clock } from './clock.js';
import type {
  ConsumptionDto,
  DashboardDto,
  EntryPageDto,
  EntryQueryDto,
  ProjectConsumptionDto,
} from './consumption.dto.js';
import { type ConsumptionRow, ConsumptionRepository } from './consumption.repository.js';
import { decodeEntryCursor, encodeEntryCursor } from './entry-cursor.js';

const DEFAULT_PAGE_SIZE = 50;

/** The dashboard, a project's consumption and its entries, from the stored valuation (ADR-012). */
@Injectable()
export class ConsumptionService {
  constructor(
    private readonly repository: ConsumptionRepository,
    private readonly catalog: CatalogRepository,
    private readonly clock: Clock,
  ) {}

  async dashboard(): Promise<DashboardDto> {
    const today = await this.today();
    const rows = await this.repository.projects(windowEnding(today), { status: 'active' });
    return {
      today,
      projects: rows.map((row) => ({
        id: row.id,
        code: row.code,
        name: row.name,
        clientId: row.clientId,
        clientName: row.clientName,
        ...consumptionOf(row),
      })),
    };
  }

  async project(projectId: string): Promise<ProjectConsumptionDto> {
    const today = await this.today();
    const [row] = await this.repository.projects(windowEnding(today), { projectId });
    // Another organisation's project is simply not found (TEN-03).
    if (!row) {
      throw new NotFoundException('No such project');
    }
    const weeks = await this.repository.weeks(projectId);
    return {
      projectId,
      today,
      ...consumptionOf(row),
      weeks: weeks.map((week) => ({
        weekStart: week.weekStart,
        consumedAmount: roundForDisplay(week.consumedAmount),
        hours: roundForDisplay(week.hours),
      })),
    };
  }

  async entries(projectId: string, query: EntryQueryDto): Promise<EntryPageDto> {
    if (!(await this.catalog.findProject(projectId))) {
      throw new NotFoundException('No such project');
    }
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const after = query.cursor === undefined ? undefined : decodeEntryCursor(query.cursor);
    // One more than a page, to know whether another page follows.
    const rows = await this.repository.entries(projectId, limit + 1, after);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map((row) => ({
        id: row.id,
        workDate: row.workDate,
        personId: row.personId,
        personName: row.personName,
        hours: row.hours,
        description: row.description,
        rate: row.rate,
        valuedAmount: row.valuedAmount === null ? null : roundForDisplay(row.valuedAmount),
      })),
      nextCursor: rows.length > limit && last ? encodeEntryCursor(last) : null,
    };
  }

  /** CALC-04: "today" in the organisation's time zone. */
  private async today(): Promise<string> {
    return todayIn(await this.repository.timeZone(), this.clock.now());
  }
}

/** ConsumptionDto's fields as a plain object, to spread into the read models. */
type Consumption = Pick<ConsumptionDto, keyof ConsumptionDto>;

function windowEnding(today: string) {
  return { from: burnRateWindowStart(today), to: today };
}

/** The exact stored values, with the derived ones, rounded for display only now (CALC-01). */
function consumptionOf(row: ConsumptionRow): Consumption {
  const burnRate = burnRatePerWeek(row.windowAmount);
  const runway = runwayWeeks(row.budgetAmount, row.consumedAmount, burnRate);
  return {
    budgetAmount: roundForDisplay(row.budgetAmount),
    consumedAmount: roundForDisplay(row.consumedAmount),
    remainingAmount: roundForDisplay(new Big(row.budgetAmount).minus(row.consumedAmount)),
    consumedPercent: roundPercentForDisplay(consumedPercent(row.consumedAmount, row.budgetAmount)),
    consumedHours: roundForDisplay(row.consumedHours),
    unvaluedHours: roundForDisplay(row.unvaluedHours),
    burnRatePerWeek: roundForDisplay(burnRate),
    runwayWeeks: runway === null ? null : roundForDisplay(runway),
    recalculating: row.recalculating,
  };
}
