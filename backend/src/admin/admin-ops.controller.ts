import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsString, MaxLength } from 'class-validator';
import { AccessTokenGuard, type AuthenticatedRequest } from '../auth/access-token.guard';
import { AdminOpsService } from './admin-ops.service';
import { AdminSessionGuard } from './admin-session.guard';

class ReasonDto {
  @IsString() @MaxLength(500) reason!: string;
}

// Behind the two-step code like the rest of the panel; each action's role is checked in the service.
@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(AccessTokenGuard, AdminSessionGuard)
@Controller('admin')
export class AdminOpsController {
  constructor(private readonly ops: AdminOpsService) {}

  @Get('stats')
  @ApiOperation({ summary: 'Dashboard figures about KASSA itself (no business sales)' })
  stats(@Req() req: AuthenticatedRequest) { return this.ops.stats(req.userId); }

  @Get('payments')
  @ApiOperation({ summary: 'Subscription payments across all businesses' })
  payments(@Req() req: AuthenticatedRequest, @Query('status') status?: string, @Query('search') search?: string, @Query('page') page?: string) {
    return this.ops.payments(req.userId, { status: typeof status === 'string' ? status : undefined, search: typeof search === 'string' ? search : undefined, page: Number.parseInt(page ?? '1', 10) });
  }

  @Post('payments/:paymentId/recheck')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Finance and super admins: ask Monnify again about a payment that is still waiting' })
  recheck(@Req() req: AuthenticatedRequest, @Param('paymentId', new ParseUUIDPipe()) paymentId: string) { return this.ops.recheckPayment(req.userId, paymentId); }

  @Get('users')
  @ApiOperation({ summary: 'People\'s accounts; search by name or email' })
  users(@Req() req: AuthenticatedRequest, @Query('search') search?: string, @Query('suspended') suspended?: string, @Query('page') page?: string) {
    return this.ops.users(req.userId, { search: typeof search === 'string' ? search : undefined, suspended: suspended === '1', page: Number.parseInt(page ?? '1', 10) });
  }

  @Post('users/:userId/suspend')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Super admins: suspend a person\'s account, with a reason' })
  suspend(@Req() req: AuthenticatedRequest, @Param('userId', new ParseUUIDPipe()) userId: string, @Body() body: ReasonDto) { return this.ops.setSuspended(req.userId, userId, true, body.reason); }

  @Post('users/:userId/unsuspend')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Super admins: lift a suspension, with a reason' })
  unsuspend(@Req() req: AuthenticatedRequest, @Param('userId', new ParseUUIDPipe()) userId: string, @Body() body: ReasonDto) { return this.ops.setSuspended(req.userId, userId, false, body.reason); }
}
