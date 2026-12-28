import { Body, Controller, Delete, Get, HttpCode, Patch, Post, Req, SetMetadata, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AccessTokenGuard, type AuthenticatedRequest } from './access-token.guard';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RefreshSessionDto } from './dto/refresh-session.dto';
import { RegisterDto } from './dto/register.dto';
import { DeleteAccountDto } from './dto/delete-account.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ConfirmSignupDto } from './dto/confirm-signup.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ForgotPasswordDto, ResetPasswordDto } from './dto/password-recovery.dto';
import { VerifyEmailDto } from './dto/email-verification.dto';
import { ALLOW_UNVERIFIED_EMAIL } from './email-verification';

@ApiTags('Authentication')
@SetMetadata(ALLOW_UNVERIFIED_EMAIL, true)
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @ApiOperation({ summary: 'Register a new merchant user' })
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Post('signup/verify')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Finish a sign-up that is waiting for its email code, and sign in' })
  confirmSignup(@Body() dto: ConfirmSignupDto) {
    return this.auth.confirmSignup(dto);
  }

  @Post('login')
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @ApiOperation({ summary: 'Log in with email and password' })
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  @Post('forgot-password')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.auth.forgotPassword(dto);
  }

  @Post('reset-password')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.auth.resetPassword(dto);
  }

  @Post('refresh')
  @Throttle({ default: { ttl: 60_000, limit: 60 } })
  @ApiOperation({ summary: 'Renew a short-lived access token using an active remembered session' })
  refresh(@Body() dto: RefreshSessionDto) {
    return this.auth.refresh(dto);
  }

  @Post('logout')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @ApiOperation({ summary: 'Revoke a remembered session token' })
  logout(@Body() dto: RefreshSessionDto) {
    return this.auth.logout(dto);
  }

  @Post('change-password')
  @UseGuards(AccessTokenGuard)
  @ApiBearerAuth()
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @ApiOperation({ summary: 'Update own password after confirming current password; revoke remembered sessions' })
  changePassword(@Req() req: AuthenticatedRequest, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(req.userId, dto);
  }

  @Delete('me')
  @UseGuards(AccessTokenGuard)
  @ApiBearerAuth()
  @Throttle({ default: { ttl: 60_000, limit: 3 } })
  @ApiOperation({
    summary: 'Permanently close own Kassa login, anonymize personal profile and revoke all sessions',
    description: 'Financial records and merchant businesses remain for accounting. Requires current password and exact confirmation phrase.',
  })
  deleteAccount(@Req() req: AuthenticatedRequest, @Body() dto: DeleteAccountDto) {
    return this.auth.deleteAccount(req.userId, dto);
  }

  @Post('send-email-code')
  @HttpCode(200)
  @UseGuards(AccessTokenGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  sendEmailCode(@Req() req: AuthenticatedRequest) {
    return this.auth.sendEmailCode(req.userId);
  }

  @Post('verify-email')
  @HttpCode(200)
  @UseGuards(AccessTokenGuard)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  verifyEmail(@Req() req: AuthenticatedRequest, @Body() dto: VerifyEmailDto) {
    return this.auth.verifyEmailCode(req.userId, dto.code);
  }

  @Get('me')
  // Asked by the header, sidebar and body of every page, so it gets more room than the default.
  @Throttle({ default: { ttl: 60_000, limit: 180 } })
  @UseGuards(AccessTokenGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get the authenticated user profile' })
  getMe(@Req() request: AuthenticatedRequest) {
    return this.auth.getProfile(request.userId);
  }

  @Patch('me')
  @UseGuards(AccessTokenGuard)
  @ApiBearerAuth()
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Update your own name and phone number' })
  updateMe(@Req() request: AuthenticatedRequest, @Body() dto: UpdateProfileDto) {
    return this.auth.updateProfile(request.userId, dto);
  }
}
