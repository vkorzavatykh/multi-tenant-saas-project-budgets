import { Module } from '@nestjs/common';
import { MyOrganisationsController, OrganisationController } from './organisations.controller.js';
import { OrganisationsRepository } from './organisations.repository.js';

@Module({
  controllers: [MyOrganisationsController, OrganisationController],
  providers: [OrganisationsRepository],
})
export class OrganisationsModule {}
