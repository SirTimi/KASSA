import { Body, Controller, Delete, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AccessTokenGuard, type AuthenticatedRequest } from '../auth/access-token.guard';
import { RegisterPushDeviceDto, RemovePushDeviceDto } from './dto/push-device.dto';
import { NotificationsService } from './notifications.service';

@ApiTags('Notifications')
@ApiBearerAuth()
@UseGuards(AccessTokenGuard)
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Post('devices')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  @ApiOperation({ summary: 'Register this phone for push notifications' })
  register(@Req() req: AuthenticatedRequest, @Body() dto: RegisterPushDeviceDto) {
    return this.notifications.register(req.userId, dto);
  }

  @Delete('devices')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  @ApiOperation({ summary: 'Stop push notifications to this phone (sign-out)' })
  remove(@Req() req: AuthenticatedRequest, @Body() dto: RemovePushDeviceDto) {
    return this.notifications.remove(req.userId, dto.token);
  }
}
