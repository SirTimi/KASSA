import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SubscriptionController } from './subscription.controller';
import { SubscriptionService } from './subscription.service';
import { MonnifyWebhookController } from './monnify-webhook.controller';

@Module({
  imports: [AuthModule],
  controllers: [SubscriptionController, MonnifyWebhookController],
  providers: [SubscriptionService],
  exports: [SubscriptionService],
})
export class SubscriptionModule {}
