import { ApiProperty } from '@nestjs/swagger';

export class SubscriptionDto {
  @ApiProperty({
    example: 'active',
    description: 'Stripe’s status, as last fetched from Stripe (BIL-02)',
  })
  status!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  currentPeriodEnd!: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When a cancelled subscription ends; null while it renews',
  })
  cancelAt!: string | null;
}

export class BillingDto {
  @ApiProperty({ description: 'False when the server has no Stripe key: billing is switched off' })
  configured!: boolean;

  @ApiProperty({
    type: SubscriptionDto,
    nullable: true,
    description: 'Null until Stripe has confirmed a subscription',
  })
  subscription!: SubscriptionDto | null;

  @ApiProperty({
    description:
      'No subscription, or only one that has ended: an owner may start checkout (BIL-07)',
  })
  checkoutAvailable!: boolean;

  @ApiProperty({ description: 'A Stripe customer exists: an owner may open the billing portal' })
  portalAvailable!: boolean;
}

export class RedirectDto {
  @ApiProperty({ format: 'uri', description: 'A Stripe-hosted page to send the browser to' })
  url!: string;
}
