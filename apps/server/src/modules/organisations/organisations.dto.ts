import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';
import { PERMISSIONS, type Permission, type Role } from '../tenancy/permissions.js';

// ISO 4217 currencies and IANA time zones as Node's Intl knows them; Intl lists UTC only as an alias.
const CURRENCIES = Intl.supportedValuesOf('currency');
const TIME_ZONES = ['UTC', ...Intl.supportedValuesOf('timeZone')];
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NOT_BLANK = /\S/;

export class CreateOrganisationDto {
  @ApiProperty({ minLength: 1, maxLength: 100, example: 'Acme Studio' })
  @IsString()
  @Length(1, 100)
  @Matches(NOT_BLANK, { message: 'name must not be blank' })
  name!: string;

  @ApiProperty({ pattern: SLUG.source, minLength: 3, maxLength: 50, example: 'acme-studio' })
  @IsString()
  @Length(3, 50)
  @Matches(SLUG, { message: 'slug must be lowercase letters and digits, joined by hyphens' })
  slug!: string;

  @ApiProperty({ description: 'ISO 4217 code', example: 'EUR' })
  @IsIn(CURRENCIES)
  currency!: string;

  @ApiProperty({ description: 'IANA time zone', example: 'Europe/Warsaw' })
  @IsIn(TIME_ZONES)
  timeZone!: string;
}

/** The settings an owner can change (docs/domain.md §4). The slug stays as created. */
export class UpdateOrganisationDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 100 })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  @Matches(NOT_BLANK, { message: 'name must not be blank' })
  name?: string;

  @ApiPropertyOptional({ description: 'ISO 4217 code' })
  @IsOptional()
  @IsIn(CURRENCIES)
  currency?: string;

  @ApiPropertyOptional({ description: 'IANA time zone' })
  @IsOptional()
  @IsIn(TIME_ZONES)
  timeZone?: string;
}

export class OrganisationDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  currency!: string;

  @ApiProperty()
  timeZone!: string;

  @ApiProperty({ enum: ['owner', 'admin', 'member'], description: "The caller's role" })
  role!: Role;

  @ApiProperty({
    enum: Object.keys(PERMISSIONS),
    isArray: true,
    description:
      'What the caller may do here (docs/domain.md §4). The UI hides the rest; the API checks every call',
  })
  permissions!: Permission[];
}
