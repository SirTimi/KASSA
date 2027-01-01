import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminController } from './admin.controller';
import { AdminGateController } from './admin-gate.controller';
import { AdminOpsController } from './admin-ops.controller';
import { AdminOpsService } from './admin-ops.service';
import { SubscriptionModule } from '../subscription/subscription.module';
import { AdminService } from './admin.service';
import { AdminSessionGuard } from './admin-session.guard';
import { TwoStepService } from './two-step.service';

@Module({
  imports: [AuthModule, SubscriptionModule],
  controllers: [AdminGateController, AdminController, AdminOpsController],
  providers: [AdminService, AdminOpsService, TwoStepService, AdminSessionGuard],
})
export class AdminModule {}
