import { Module } from '@nestjs/common';
import { MyOrganisationsController, OrganisationController } from './organisations.controller.js';
import { OrganisationsRepository } from './organisations.repository.js';
import { OrganisationsService } from './organisations.service.js';

@Module({
  controllers: [MyOrganisationsController, OrganisationController],
  providers: [OrganisationsRepository, OrganisationsService],
})
export class OrganisationsModule {}
