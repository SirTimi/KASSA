import { Body, Controller, Get, Patch, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsArray, IsInt, IsString, Max, MaxLength, Min } from 'class-validator';
import { AccessTokenGuard, type AuthenticatedRequest } from '../auth/access-token.guard';
import { AdminService } from './admin.service';

// The shape is checked here; the business rules (prices, limits, order of the
// plans) are checked in plan-change.ts, which answers in plain words.
class UpdatePlansDto {
  @IsString() @MaxLength(32) version!: string;
  @IsString() @MaxLength(500) reason!: string;
  @IsArray() tiers!: unknown[];
  @IsInt() @Min(0) @Max(90) quarterlyDiscountPercent!: number;
  @IsInt() @Min(0) @Max(90) annualDiscountPercent!: number;
}

// Every route here re-checks the administrator's role on the server
// (AdminService -> requireAdmin). A signed-in non-admin gets 403.
@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(AccessTokenGuard)
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('me')
  @ApiOperation({ summary: 'The signed-in administrator and role' })
  me(@Req() req: AuthenticatedRequest) { return this.admin.me(req.userId); }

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
}
