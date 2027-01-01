import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsString, MaxLength } from 'class-validator';
import { AccessTokenGuard, type AuthenticatedRequest } from '../auth/access-token.guard';
import { AdminService } from './admin.service';
import { adminSessionToken } from './admin-session.guard';
import { TwoStepService } from './two-step.service';

class TwoStepCodeDto {
  @IsString() @MaxLength(20) code!: string;
}

// The way into the admin panel. These routes need a signed-in administrator
// but not yet a two-step code, because they are how the code is set up and
// entered. Everything else under /admin is behind AdminSessionGuard.
@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(AccessTokenGuard)
@Controller('admin')
export class AdminGateController {
  constructor(private readonly admin: AdminService, private readonly twoStep: TwoStepService) {}
  private token(req: AuthenticatedRequest) { return adminSessionToken(req as unknown as { headers: Record<string, unknown> }); }

  @Get('me')
  @ApiOperation({ summary: 'The signed-in administrator, role, and whether two-step sign-in is set up and passed' })
  async me(@Req() req: AuthenticatedRequest) {
    const me = await this.admin.me(req.userId);
    return { ...me, twoStep: await this.twoStep.state(req.userId, this.token(req)) };
  }

  @Post('two-step/setup')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 6 } })
  @ApiOperation({ summary: 'Start setting up two-step sign-in: a secret for the authenticator app' })
  setup(@Req() req: AuthenticatedRequest) { return this.twoStep.beginSetup(req.userId); }

  @Post('two-step/confirm')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Finish setting up with the first code; returns recovery codes once' })
  confirm(@Req() req: AuthenticatedRequest, @Body() body: TwoStepCodeDto) { return this.twoStep.confirmSetup(req.userId, body.code); }

  @Post('two-step/verify')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Open the admin panel with an authenticator or recovery code' })
  verify(@Req() req: AuthenticatedRequest, @Body() body: TwoStepCodeDto) { return this.twoStep.verify(req.userId, body.code); }

  @Post('two-step/lock')
  @HttpCode(200)
  @ApiOperation({ summary: 'Close the admin panel in this browser' })
  lock(@Req() req: AuthenticatedRequest) { return this.twoStep.lock(req.userId, this.token(req)); }
}
