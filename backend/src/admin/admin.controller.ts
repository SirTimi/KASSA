import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsArray, IsEmail, IsIn, IsInt, IsString, Max, MaxLength, Min } from 'class-validator';
import { ADMIN_ROLES } from './admin-access';
import { PAID_TIER_CODES } from '../subscription/plan-catalogue';
import { MAX_GRANT_DAYS } from './plan-grant';
import { AccessTokenGuard, type AuthenticatedRequest } from '../auth/access-token.guard';
import { AdminService } from './admin.service';
import { AdminSessionGuard } from './admin-session.guard';

// The shape is checked here; the business rules (prices, limits, order of the
// plans) are checked in plan-change.ts, which answers in plain words.
class UpdatePlansDto {
  @IsString() @MaxLength(32) version!: string;
  @IsString() @MaxLength(500) reason!: string;
  @IsArray() tiers!: unknown[];
  @IsInt() @Min(0) @Max(90) quarterlyDiscountPercent!: number;
  @IsInt() @Min(0) @Max(90) annualDiscountPercent!: number;
}

class GrantPlanDto {
  @IsIn(PAID_TIER_CODES as readonly string[]) tier!: string;
  @IsInt() @Min(1) @Max(MAX_GRANT_DAYS) days!: number;
  @IsString() @MaxLength(500) reason!: string;
}

class AddAdminDto {
  @IsEmail() @MaxLength(254) email!: string;
  @IsIn(ADMIN_ROLES as readonly string[]) role!: string;
  @IsString() @MaxLength(500) reason!: string;
}
class ChangeAdminDto {
  @IsIn(ADMIN_ROLES as readonly string[]) role!: string;
  @IsString() @MaxLength(500) reason!: string;
}
class RemoveAdminDto {
  @IsString() @MaxLength(500) reason!: string;
}

// Every route here needs a two-step code entered in this browser
// (AdminSessionGuard) and re-checks the administrator's role on the server
// (AdminService -> requireAdmin). A signed-in non-admin gets 403.
@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(AccessTokenGuard, AdminSessionGuard)
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('plans')
  @ApiOperation({ summary: 'Plans, prices, limits, features and discounts as currently set' })
  plans(@Req() req: AuthenticatedRequest) { return this.admin.plans(req.userId); }

  @Patch('plans')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Finance and super admins: change plans and pricing, with a reason' })
  updatePlans(@Req() req: AuthenticatedRequest, @Body() body: UpdatePlansDto) {
    return this.admin.updatePlans(req.userId, body as unknown as Record<string, unknown>);
  }

  @Get('audit-log')
  @ApiOperation({ summary: 'The latest admin actions' })
  auditLog(@Req() req: AuthenticatedRequest, @Query('limit') limit?: string) {
    return this.admin.auditLog(req.userId, Number.parseInt(limit ?? '50', 10));
  }

  @Get('businesses')
  @ApiOperation({ summary: 'Businesses, newest first; search by business name or owner email' })
  businesses(@Req() req: AuthenticatedRequest, @Query('search') search?: string, @Query('page') page?: string) {
    return this.admin.businesses(req.userId, typeof search === 'string' ? search : '', Number.parseInt(page ?? '1', 10));
  }

  @Get('businesses/:businessId')
  @ApiOperation({ summary: 'One business: owner, current plan and subscription payments' })
  business(@Req() req: AuthenticatedRequest, @Param('businessId', new ParseUUIDPipe()) businessId: string) {
    return this.admin.business(req.userId, businessId);
  }

  @Post('businesses/:businessId/grant-plan')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Finance and super admins: give a plan or extra time without a payment, with a reason' })
  grantPlan(@Req() req: AuthenticatedRequest, @Param('businessId', new ParseUUIDPipe()) businessId: string, @Body() body: GrantPlanDto) {
    return this.admin.grantPlan(req.userId, businessId, body);
  }

  @Get('admins')
  @ApiOperation({ summary: 'Super admins: everyone with admin access' })
  admins(@Req() req: AuthenticatedRequest) { return this.admin.admins(req.userId); }

  @Post('admins')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Super admins: give an existing account an admin role, with a reason' })
  addAdmin(@Req() req: AuthenticatedRequest, @Body() body: AddAdminDto) {
    return this.admin.setAdminRole(req.userId, { email: body.email }, body.role, body.reason);
  }

  @Patch('admins/:adminId')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Super admins: change an administrator\'s role, with a reason' })
  changeAdmin(@Req() req: AuthenticatedRequest, @Param('adminId', new ParseUUIDPipe()) adminId: string, @Body() body: ChangeAdminDto) {
    return this.admin.setAdminRole(req.userId, { id: adminId }, body.role, body.reason);
  }

  @Post('admins/:adminId/remove')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Super admins: remove admin access, with a reason' })
  removeAdmin(@Req() req: AuthenticatedRequest, @Param('adminId', new ParseUUIDPipe()) adminId: string, @Body() body: RemoveAdminDto) {
    return this.admin.setAdminRole(req.userId, { id: adminId }, null, body.reason);
  }

  @Post('admins/:adminId/reset-two-step')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Super admins: clear another administrator\'s two-step sign-in so they can set it up again' })
  resetTwoStep(@Req() req: AuthenticatedRequest, @Param('adminId', new ParseUUIDPipe()) adminId: string, @Body() body: RemoveAdminDto) {
    return this.admin.resetTwoStep(req.userId, adminId, body.reason);
  }
}
