import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SubscriptionController } from './subscription.controller';
import { SubscriptionService } from './subscription.service';
import { MonnifyWebhookController } from './monnify-webhook.controller';
import { PublicPlansController } from './public-plans.controller';

@Module({
  imports: [AuthModule],
  controllers: [SubscriptionController, MonnifyWebhookController, PublicPlansController],
  providers: [SubscriptionService],
  exports: [SubscriptionService],
})
export class SubscriptionModule {}
