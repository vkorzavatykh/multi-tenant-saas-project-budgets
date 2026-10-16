import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { clients, eq, people, projects } from '@project-budgets/db';
import { isUniqueViolation } from '../database/postgres-errors.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import type { ClientDto, PersonDto, ProjectDto } from './catalog.dto.js';

/** A unique value (a project code, a person's email) already in use in the organisation. */
export class DuplicateError extends Error {}

const clientColumns = { id: clients.id, name: clients.name };
const projectColumns = {
  id: projects.id,
  clientId: projects.clientId,
  code: projects.code,
  name: projects.name,
  budgetAmount: projects.budgetAmount,
  status: projects.status,
};
const personColumns = { id: people.id, email: people.email, name: people.name };

function rethrow(error: unknown, constraint: string, message: string): never {
  throw isUniqueViolation(error, constraint) ? new DuplicateError(message) : error;
}

/** Clients, projects and people of the current organisation. RLS limits every query to it. */
@Injectable()
export class CatalogRepository {
  constructor(private readonly context: TenantContext) {}

  private get tx() {
    return this.context.current.transaction;
  }

  // Clients

  listClients(): Promise<ClientDto[]> {
    return this.tx.select(clientColumns).from(clients).orderBy(clients.name);
  }

  async findClient(id: string): Promise<ClientDto | undefined> {
    const [client] = await this.tx.select(clientColumns).from(clients).where(eq(clients.id, id));
    return client;
  }

  async createClient(name: string): Promise<ClientDto> {
    const { organisationId } = this.context.current;
    const [client] = await this.tx
      .insert(clients)
      .values({ id: randomUUID(), organisationId, name })
      .returning(clientColumns);
    return required(client);
  }

  async renameClient(id: string, name: string): Promise<ClientDto | undefined> {
    const [client] = await this.tx
      .update(clients)
      .set({ name })
      .where(eq(clients.id, id))
      .returning(clientColumns);
    return client;
  }

  // Projects

  listProjects(status?: 'active' | 'archived'): Promise<ProjectDto[]> {
    return this.tx
      .select(projectColumns)
      .from(projects)
      .where(status ? eq(projects.status, status) : undefined)
      .orderBy(projects.code);
  }

  async findProject(id: string): Promise<ProjectDto | undefined> {
    const [project] = await this.tx
      .select(projectColumns)
      .from(projects)
      .where(eq(projects.id, id));
    return project;
  }

  async createProject(input: Omit<ProjectDto, 'id' | 'status'>): Promise<ProjectDto> {
    const { organisationId } = this.context.current;
    try {
      const [project] = await this.tx
        .insert(projects)
        .values({ id: randomUUID(), organisationId, ...input })
        .returning(projectColumns);
      return required(project);
    } catch (error) {
      rethrow(error, 'projects_organisation_id_code_unique', 'A project with this code exists');
    }
  }

  async updateProject(
    id: string,
    changes: Partial<Omit<ProjectDto, 'id'>>,
  ): Promise<ProjectDto | undefined> {
    if (Object.keys(changes).length === 0) {
      return this.findProject(id);
    }
    try {
      const [project] = await this.tx
        .update(projects)
        .set(changes)
        .where(eq(projects.id, id))
        .returning(projectColumns);
      return project;
    } catch (error) {
      rethrow(error, 'projects_organisation_id_code_unique', 'A project with this code exists');
    }
  }

  // People

  listPeople(): Promise<PersonDto[]> {
    return this.tx.select(personColumns).from(people).orderBy(people.name);
  }

  async findPerson(id: string): Promise<PersonDto | undefined> {
    const [person] = await this.tx.select(personColumns).from(people).where(eq(people.id, id));
    return person;
  }

  async createPerson(input: Omit<PersonDto, 'id'>): Promise<PersonDto> {
    const { organisationId } = this.context.current;
    try {
      const [person] = await this.tx
        .insert(people)
        .values({ id: randomUUID(), organisationId, ...input })
        .returning(personColumns);
      return required(person);
    } catch (error) {
      rethrow(error, 'people_organisation_id_email_unique', 'A person with this email exists');
    }
  }

  async updatePerson(
    id: string,
    changes: Partial<Omit<PersonDto, 'id'>>,
  ): Promise<PersonDto | undefined> {
    if (Object.keys(changes).length === 0) {
      const [person] = await this.tx.select(personColumns).from(people).where(eq(people.id, id));
      return person;
    }
    try {
      const [person] = await this.tx
        .update(people)
        .set(changes)
        .where(eq(people.id, id))
        .returning(personColumns);
      return person;
    } catch (error) {
      rethrow(error, 'people_organisation_id_email_unique', 'A person with this email exists');
    }
  }
}

function required<T>(row: T | undefined): T {
  if (row === undefined) {
    throw new Error('The row wasn’t written');
  }
  return row;
}
