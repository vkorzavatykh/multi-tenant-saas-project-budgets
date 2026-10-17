import { Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import { SignedRequest } from '../tenancy/same-origin.guard.js';
import { StripeWebhooks } from './stripe-webhooks.js';

/**
 * Stripe's endpoint, not the web app's: no session and no Origin header, so it is anonymous and skips
 * the origin check; the signature authenticates each request instead (docs/security.md §6). Left out
 * of the OpenAPI document, which describes the web app's API.
 */
@AllowAnonymous()
@SignedRequest()
@ApiExcludeController()
@Controller('billing/webhook')
export class StripeWebhookController {
  constructor(private readonly webhooks: StripeWebhooks) {}

  @Post()
  @HttpCode(200)
  async receive(
    // The JSON parser's copy of the bytes as received (AuthModule's bodyParser.rawBody).
    @Req() request: { rawBody?: Buffer },
    @Headers('stripe-signature') signature: string | undefined,
  ): Promise<{ received: true }> {
    await this.webhooks.receive(request.rawBody, signature);
    return { received: true };
  }
}
