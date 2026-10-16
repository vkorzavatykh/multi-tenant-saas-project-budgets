import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';

const NOT_BLANK = /\S/;
const CODE = /^[A-Z0-9][A-Z0-9_-]{0,31}$/;
// A positive amount with at most 12 digits before the point and 2 after: numeric(14,2) (CALC-03).
// It crosses the API as a string, never a JSON number (ADR-011).
const AMOUNT = /^(?!0+(?:\.0{1,2})?$)\d{1,12}(?:\.\d{1,2})?$/;

const trimmed = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const upper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;
const lower = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

const notBlank = { message: '$property must not be blank' };
const amountMessage = {
  message: '$property must be a positive decimal string with at most 2 decimals, such as "1250.50"',
};
const codeMessage = {
  message: '$property must be letters, digits, "-" and "_", up to 32 characters, such as WEB-01',
};

// Clients

export class ClientDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;
}

export class SaveClientDto {
  @ApiProperty({ minLength: 1, maxLength: 200, example: 'Northwind' })
  @Transform(trimmed)
  @IsString()
  @Length(1, 200)
  @Matches(NOT_BLANK, notBlank)
  name!: string;
}

// Projects

export class ProjectDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  clientId!: string;

  @ApiProperty({ example: 'WEB-01' })
  code!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ description: 'Decimal string, 2 decimals', example: '1250.50' })
  budgetAmount!: string;

  @ApiProperty({ enum: ['active', 'archived'] })
  status!: 'active' | 'archived';
}

export class CreateProjectDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  clientId!: string;

  @ApiProperty({ pattern: CODE.source, example: 'WEB-01', description: 'Stored uppercase' })
  @Transform(upper)
  @IsString()
  @Matches(CODE, codeMessage)
  code!: string;

  @ApiProperty({ minLength: 1, maxLength: 200 })
  @Transform(trimmed)
  @IsString()
  @Length(1, 200)
  @Matches(NOT_BLANK, notBlank)
  name!: string;

  @ApiProperty({ example: '1250.50', description: 'Positive, at most 2 decimals (CALC-03)' })
  @IsString()
  @Matches(AMOUNT, amountMessage)
  budgetAmount!: string;
}

export class UpdateProjectDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  clientId?: string;

  @ApiPropertyOptional({ pattern: CODE.source })
  @IsOptional()
  @Transform(upper)
  @IsString()
  @Matches(CODE, codeMessage)
  code?: string;

  @ApiPropertyOptional({ minLength: 1, maxLength: 200 })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @Length(1, 200)
  @Matches(NOT_BLANK, notBlank)
  name?: string;

  @ApiPropertyOptional({ example: '1250.50' })
  @IsOptional()
  @IsString()
  @Matches(AMOUNT, amountMessage)
  budgetAmount?: string;
}

export class ProjectListQueryDto {
  @ApiPropertyOptional({ enum: ['active', 'archived'] })
  @IsOptional()
  @IsIn(['active', 'archived'])
  status?: 'active' | 'archived';
}

// People

export class PersonDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'Lowercased; unique in the organisation' })
  email!: string;

  @ApiProperty()
  name!: string;
}

export class CreatePersonDto {
  @ApiProperty({ format: 'email' })
  @Transform(lower)
  @IsEmail()
  @Length(3, 254)
  email!: string;

  @ApiProperty({ minLength: 1, maxLength: 200 })
  @Transform(trimmed)
  @IsString()
  @Length(1, 200)
  @Matches(NOT_BLANK, notBlank)
  name!: string;
}

export class UpdatePersonDto {
  @ApiPropertyOptional({ format: 'email' })
  @IsOptional()
  @Transform(lower)
  @IsEmail()
  @Length(3, 254)
  email?: string;

  @ApiPropertyOptional({ minLength: 1, maxLength: 200 })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @Length(1, 200)
  @Matches(NOT_BLANK, notBlank)
  name?: string;
}
