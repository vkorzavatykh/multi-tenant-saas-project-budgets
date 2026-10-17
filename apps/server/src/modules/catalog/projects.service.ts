import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditLog } from '../audit/audit-log.js';
import { Entitlements } from '../billing/entitlements.js';
import { ValuationService } from '../valuation/valuation.service.js';
import type { CreateProjectDto, ProjectDto, UpdateProjectDto } from './catalog.dto.js';
import { CatalogRepository, DuplicateError } from './catalog.repository.js';

const FIELDS = ['clientId', 'code', 'name', 'budgetAmount'] as const;

/** Projects and their budgets; every change is audited (AUD-01), and the plan limits active projects (BIL-05). */
@Injectable()
export class ProjectsService {
  constructor(
    private readonly catalog: CatalogRepository,
    private readonly audit: AuditLog,
    private readonly valuation: ValuationService,
    private readonly entitlements: Entitlements,
  ) {}

  list(status?: 'active' | 'archived'): Promise<ProjectDto[]> {
    return this.catalog.listProjects(status);
  }

  async get(id: string): Promise<ProjectDto> {
    return found(await this.catalog.findProject(id));
  }

  async create(input: CreateProjectDto): Promise<ProjectDto> {
    await this.requireClient(input.clientId);
    await this.entitlements.requireProjectPlace();
    const project = await duplicatesAsConflict(() =>
      this.catalog.createProject({
        clientId: input.clientId,
        code: input.code,
        name: input.name,
        budgetAmount: input.budgetAmount,
      }),
    );
    // A project starts with zero totals, so its consumption reads as 0 rather than missing.
    await this.valuation.recalculate([project.id]);
    await this.audit.record({
      action: 'project.created',
      entity: 'project',
      entityId: project.id,
      data: { code: project.code, name: project.name, budgetAmount: project.budgetAmount },
    });
    return project;
  }

  async update(id: string, input: UpdateProjectDto): Promise<ProjectDto> {
    const before = await this.get(id);
    if (input.clientId !== undefined) {
      await this.requireClient(input.clientId);
    }
    const changes = Object.fromEntries(
      FIELDS.filter((field) => input[field] !== undefined).map((field) => [field, input[field]]),
    );
    const after = found(await duplicatesAsConflict(() => this.catalog.updateProject(id, changes)));
    const changed = FIELDS.filter((field) => before[field] !== after[field]);
    if (changed.includes('budgetAmount')) {
      await this.valuation.evaluateAlerts(id);
    }
    if (changed.length > 0) {
      await this.audit.record({
        action: 'project.updated',
        entity: 'project',
        entityId: id,
        data: Object.fromEntries(
          changed.map((field) => [field, { from: before[field], to: after[field] }]),
        ),
      });
    }
    return after;
  }

  /** Archives or reactivates a project. A project already in that state stays as it is. */
  async setStatus(id: string, status: 'active' | 'archived'): Promise<ProjectDto> {
    const before = await this.get(id);
    if (before.status === status) {
      return before;
    }
    if (status === 'active') {
      await this.entitlements.requireProjectPlace();
    }
    const after = found(await this.catalog.updateProject(id, { status }));
    await this.audit.record({
      action: status === 'archived' ? 'project.archived' : 'project.reactivated',
      entity: 'project',
      entityId: id,
      data: { code: after.code },
    });
    return after;
  }

  /** The client must be one of this organisation's: another tenant's is simply not found (TEN-03). */
  private async requireClient(clientId: string): Promise<void> {
    if (!(await this.catalog.findClient(clientId))) {
      throw new NotFoundException('No such client');
    }
  }
}

function found<T>(row: T | undefined): T {
  if (row === undefined) {
    throw new NotFoundException();
  }
  return row;
}

async function duplicatesAsConflict<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof DuplicateError) {
      throw new ConflictException(error.message);
    }
    throw error;
  }
}
