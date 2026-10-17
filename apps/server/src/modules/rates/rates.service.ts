import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditLog } from '../audit/audit-log.js';
import { CatalogRepository } from '../catalog/catalog.repository.js';
import { ValuationService } from '../valuation/valuation.service.js';
import type { CreateRateDto, RateDto, UpdateRateDto } from './rates.dto.js';
import { RatesRepository, SameStartDateError } from './rates.repository.js';

/** Default and project rates (RATE-01, RATE-04); every change is audited (AUD-01). */
@Injectable()
export class RatesService {
  constructor(
    private readonly rates: RatesRepository,
    private readonly catalog: CatalogRepository,
    private readonly audit: AuditLog,
    private readonly valuation: ValuationService,
  ) {}

  async listForPerson(personId: string): Promise<RateDto[]> {
    await this.requirePerson(personId);
    return this.rates.listForPerson(personId);
  }

  async listForProject(projectId: string): Promise<RateDto[]> {
    // Another organisation's project is simply not found (TEN-03).
    if (!(await this.catalog.findProject(projectId))) {
      throw new NotFoundException('No such project');
    }
    return this.rates.listForProject(projectId);
  }

  async create(personId: string, input: CreateRateDto): Promise<RateDto> {
    await this.requirePerson(personId);
    const projectId = input.projectId ?? null;
    // Another organisation's project is simply not found (TEN-03).
    if (projectId !== null && !(await this.catalog.findProject(projectId))) {
      throw new NotFoundException('No such project');
    }
    await this.valuation.lock();
    const rate = await sameDateAsConflict(() =>
      this.rates.create({
        personId,
        projectId,
        rate: input.rate,
        effectiveFrom: input.effectiveFrom,
      }),
    );
    // RATE-03: the affected projects are recalculated by a job, enqueued with this change.
    await this.valuation.requestRecalculation(
      await this.valuation.affectedByRate(personId, projectId),
    );
    await this.audit.record({
      action: 'rate.created',
      entity: 'rate',
      entityId: rate.id,
      data: { personId, projectId, rate: rate.rate, effectiveFrom: rate.effectiveFrom },
    });
    return rate;
  }

  async update(id: string, input: UpdateRateDto): Promise<RateDto> {
    await this.valuation.lock();
    const before = found(await this.rates.find(id));
    const changes = Object.fromEntries(
      (['rate', 'effectiveFrom'] as const)
        .filter((field) => input[field] !== undefined)
        .map((field) => [field, input[field]]),
    );
    const after = found(await sameDateAsConflict(() => this.rates.update(id, changes)));
    await this.valuation.requestRecalculation(
      await this.valuation.affectedByRate(after.personId, after.projectId),
    );
    const changed = (['rate', 'effectiveFrom'] as const).filter(
      (field) => before[field] !== after[field],
    );
    if (changed.length > 0) {
      await this.audit.record({
        action: 'rate.updated',
        entity: 'rate',
        entityId: id,
        data: {
          personId: after.personId,
          projectId: after.projectId,
          ...Object.fromEntries(
            changed.map((field) => [field, { from: before[field], to: after[field] }]),
          ),
        },
      });
    }
    return after;
  }

  async remove(id: string): Promise<void> {
    await this.valuation.lock();
    // Marked deleted: no longer listed or resolved, while its entries keep their valuation until the
    // job revalues them with the rates that remain, in one transaction (CALC-05), and removes it.
    const removed = found(await this.rates.remove(id));
    await this.valuation.requestRecalculation(
      await this.valuation.affectedByRate(removed.personId, removed.projectId),
    );
    await this.audit.record({
      action: 'rate.deleted',
      entity: 'rate',
      entityId: id,
      data: {
        personId: removed.personId,
        projectId: removed.projectId,
        rate: removed.rate,
        effectiveFrom: removed.effectiveFrom,
      },
    });
  }

  private async requirePerson(personId: string): Promise<void> {
    if (!(await this.catalog.findPerson(personId))) {
      throw new NotFoundException('No such person');
    }
  }
}

function found<T>(row: T | undefined): T {
  if (row === undefined) {
    throw new NotFoundException();
  }
  return row;
}

async function sameDateAsConflict<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof SameStartDateError) {
      throw new ConflictException(error.message);
    }
    throw error;
  }
}
