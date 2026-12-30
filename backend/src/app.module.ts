import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './auth/auth.module';
import { ClientIpThrottlerGuard } from './client-ip-throttler.guard';
import { BusinessesModule } from './businesses/businesses.module';
import { HealthModule } from './health/health.module';
import { InventoryModule } from './inventory/inventory.module';
import { SalesModule } from './sales/sales.module';
import { CustomersModule } from './customers/customers.module';
import { AdminModule } from './admin/admin.module';
import { NotificationsModule } from './notifications/notifications.module';
import { StaffBranchesModule } from './staff-branches/staff-branches.module';
import { ReportsModule } from './reports/reports.module';
import { PrismaModule } from './prisma/prisma.module';
import { PaystackModule } from './paystack/paystack.module';
import { SubscriptionModule } from './subscription/subscription.module';
import { SupportModule } from './support/support.module';
import { ExpensesModule } from './expenses/expenses.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 60 }]),
    PrismaModule,
    HealthModule,
    AuthModule,
    BusinessesModule,
    InventoryModule,
    SalesModule,
    SubscriptionModule,
    // The Paystack test-mode checkout is not used by the web or mobile app.
    // Its routes (including a public webhook) stay closed unless switched on.
    ...(process.env.KASSA_PAYSTACK_ENABLED === 'true' ? [PaystackModule] : []),
    CustomersModule,
    StaffBranchesModule,
    NotificationsModule,
    AdminModule,
    ReportsModule,
    SupportModule,
    ExpensesModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ClientIpThrottlerGuard }],
})
export class AppModule {}
