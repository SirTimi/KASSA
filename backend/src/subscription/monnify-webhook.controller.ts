import { Controller, HttpCode, Post, Req, UnauthorizedException } from '@nestjs/common';
import { ApiExcludeEndpoint } from '@nestjs/swagger';
import type { Request } from 'express';
import { monnifyConfig, validMonnifyReference, verifyMonnifySignature } from './monnify-gateway';
import { SubscriptionService } from './subscription.service';

@Controller('payments/monnify')
export class MonnifyWebhookController {
  constructor(private readonly billing: SubscriptionService) {}

  @Post('webhook')
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async webhook(@Req() request: Request & { rawBody?: Buffer }) {
    const config = monnifyConfig();
    const signature = request.headers['monnify-signature'];
    // Monnify documents unsigned sandbox notifications; live always requires HMAC.
    if (config.domain === 'live' || signature !== undefined) {
      if (!Buffer.isBuffer(request.rawBody) || !verifyMonnifySignature(request.rawBody, signature, config.secretKey)) throw new UnauthorizedException('Invalid Monnify webhook signature');
    }
    const body = request.body as { eventType?: unknown; eventData?: { paymentReference?: unknown; transactionReference?: unknown } } | null;
    const reference = body?.eventData?.paymentReference;
    const transactionReference = body?.eventData?.transactionReference;
    if (body?.eventType !== 'SUCCESSFUL_TRANSACTION' || typeof reference !== 'string' ||
        !/^KSB-[0-9a-f-]{36}$/i.test(reference) || !validMonnifyReference(transactionReference)) return { received: true, ignored: true };
    // Notification data never authorizes a subscription. The server queries Monnify again.
    return this.billing.monnifyNotification(reference, transactionReference);
  }
}
