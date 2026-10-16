import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsIn, IsString, Length } from 'class-validator';
import type { Role } from '../tenancy/permissions.js';
import type { InvitationStatus } from './invitation-token.js';

const ROLES: Role[] = ['owner', 'admin', 'member'];

export class CreateInvitationDto {
  @ApiProperty({ format: 'email', maxLength: 254 })
  @IsEmail()
  @Length(3, 254)
  email!: string;

  @ApiProperty({ enum: ROLES })
  @IsIn(ROLES)
  role!: Role;
}

export class InvitationDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty({ enum: ROLES })
  role!: Role;

  @ApiProperty({ enum: ['open', 'expired', 'accepted', 'revoked'] })
  status!: InvitationStatus;

  @ApiProperty({ format: 'date-time' })
  expiresAt!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

export class AcceptInvitationDto {
  @ApiProperty({ description: 'The token from the invitation link' })
  @IsString()
  @Length(16, 128)
  token!: string;
}

export class AcceptedInvitationDto {
  @ApiProperty({ format: 'uuid' })
  organisationId!: string;

  @ApiProperty({ enum: ROLES })
  role!: Role;
}
