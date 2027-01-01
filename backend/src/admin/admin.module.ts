import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminController } from './admin.controller';
import { AdminGateController } from './admin-gate.controller';
import { AdminService } from './admin.service';
import { AdminSessionGuard } from './admin-session.guard';
import { TwoStepService } from './two-step.service';

@Module({
  imports: [AuthModule],
  controllers: [AdminGateController, AdminController],
  providers: [AdminService, TwoStepService, AdminSessionGuard],
})
export class AdminModule {}
