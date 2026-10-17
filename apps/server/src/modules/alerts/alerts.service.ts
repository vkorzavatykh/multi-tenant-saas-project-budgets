import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditLog } from '../audit/audit-log.js';
import {
  consumedPercent,
  roundForDisplay,
  roundPercentForDisplay,
} from '../valuation/valuation.js';
import type { AlertDto } from './alerts.dto.js';
import { type AlertRow, AlertsRepository } from './alerts.repository.js';

function toDto(row: AlertRow): AlertDto {
  return {
    id: row.id,
    projectId: row.projectId,
    projectCode: row.projectCode,
    projectName: row.projectName,
    projectArchived: row.projectArchived,
    threshold: row.threshold as AlertDto['threshold'],
    raisedAt: row.raisedAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    acknowledgedAt: row.acknowledgedAt?.toISOString() ?? null,
    acknowledgedBy:
      row.acknowledgedById === null
        ? null
        : { userId: row.acknowledgedById, name: row.acknowledgedByName ?? '' },
    consumedPercent: roundPercentForDisplay(consumedPercent(row.consumedAmount, row.budgetAmount)),
    unvaluedHours: roundForDisplay(row.unvaluedHours),
  };
}

/** Budget alerts (ALR-01 … ALR-04): raised and resolved by the evaluation after each recalculation. */
@Injectable()
export class AlertsService {
  constructor(
    private readonly alerts: AlertsRepository,
    private readonly audit: AuditLog,
  ) {}

  async list(status: 'open' | 'resolved' | 'all'): Promise<AlertDto[]> {
    return (await this.alerts.list(status)).map(toDto);
  }

  /** ALR-04: acknowledging records who saw it; it stays open until the consumption drops. */
  async acknowledge(id: string): Promise<AlertDto> {
    if (!(await this.alerts.find(id))) {
      throw new NotFoundException();
    }
    if (await this.alerts.acknowledge(id)) {
      const row = await this.alerts.find(id);
      await this.audit.record({
        action: 'alert.acknowledged',
        entity: 'alert',
        entityId: id,
        data: { projectId: row?.projectId, threshold: row?.threshold },
      });
    }
    const row = await this.alerts.find(id);
    if (!row) {
      throw new NotFoundException();
    }
    return toDto(row);
  }
}
