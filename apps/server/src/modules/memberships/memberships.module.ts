import { Module } from '@nestjs/common';
import { MembersController, MyMembershipController } from './memberships.controller.js';
import { MembershipsRepository } from './memberships.repository.js';
import { MembershipsService } from './memberships.service.js';

@Module({
  controllers: [MembersController, MyMembershipController],
  providers: [MembershipsRepository, MembershipsService],
})
export class MembershipsModule {}
