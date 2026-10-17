import { Get, HttpCode, Post } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { RequirePermission, TenantController } from '../tenancy/tenant.decorators.js';
import { BillingDto, RedirectDto } from './billing.dto.js';
import { BillingService } from './billing.service.js';

@ApiTags('billing')
@TenantController('billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get()
  @RequirePermission('view')
  @ApiOperation({ summary: 'The organisation’s subscription and what an owner can do with it' })
  @ApiOkResponse({ type: BillingDto })
  get(): Promise<BillingDto> {
    return this.billing.get();
  }

  @Post('checkout')
  @HttpCode(200)
  @RequirePermission('manageBilling')
  @ApiOperation({ summary: 'Start Stripe Checkout for the Pro plan (owners only, BIL-07)' })
  @ApiOkResponse({ type: RedirectDto })
  @ApiConflictResponse({ description: 'The organisation already has a subscription' })
  @ApiServiceUnavailableResponse({ description: 'Billing is switched off or not set up' })
  checkout(): Promise<RedirectDto> {
    return this.billing.checkout();
  }

  @Post('portal')
  @HttpCode(200)
  @RequirePermission('manageBilling')
  @ApiOperation({ summary: 'Open the Stripe billing portal (owners only, BIL-07)' })
  @ApiOkResponse({ type: RedirectDto })
  @ApiConflictResponse({ description: 'There is no Stripe customer yet' })
  @ApiServiceUnavailableResponse({ description: 'Billing is switched off or not set up' })
  portal(): Promise<RedirectDto> {
    return this.billing.portal();
  }
}
