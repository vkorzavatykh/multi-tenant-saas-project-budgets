import { ConflictException, Injectable } from '@nestjs/common';
import { AuditLog } from '../audit/audit-log.js';
import { permissionsOf } from '../tenancy/permissions.js';
import type {
  CreateOrganisationDto,
  OrganisationDto,
  UpdateOrganisationDto,
} from './organisations.dto.js';
import { type OrganisationRow, OrganisationsRepository } from './organisations.repository.js';

function withPermissions(organisation: OrganisationRow): OrganisationDto {
  return { ...organisation, permissions: permissionsOf(organisation.role) };
}

@Injectable()
export class OrganisationsService {
  constructor(
    private readonly organisations: OrganisationsRepository,
    private readonly audit: AuditLog,
  ) {}

  async create(input: CreateOrganisationDto): Promise<OrganisationDto> {
    const created = await this.organisations.create(input);
    await this.audit.record({
      organisationId: created.id,
      action: 'organisation.created',
      entity: 'organisation',
      entityId: created.id,
      data: {
        name: created.name,
        slug: created.slug,
        currency: created.currency,
        timeZone: created.timeZone,
      },
    });
    return withPermissions(created);
  }

  async listMine(): Promise<OrganisationDto[]> {
    return (await this.organisations.listMine()).map(withPermissions);
  }

  async current(): Promise<OrganisationDto> {
    return withPermissions(await this.organisations.current());
  }

  async update(changes: UpdateOrganisationDto): Promise<OrganisationDto> {
    const before = await this.organisations.current();
    if (
      changes.currency !== undefined &&
      changes.currency !== before.currency &&
      (await this.organisations.hasRates())
    ) {
      throw new ConflictException('The currency can’t change once the organisation has rates');
    }
    const after = await this.organisations.update(changes);
    const changed = (['name', 'currency', 'timeZone'] as const).filter(
      (field) => before[field] !== after[field],
    );
    if (changed.length > 0) {
      await this.audit.record({
        action: 'organisation.updated',
        entity: 'organisation',
        entityId: after.id,
        data: Object.fromEntries(
          changed.map((field) => [field, { from: before[field], to: after[field] }]),
        ),
      });
    }
    return withPermissions(after);
  }
}
