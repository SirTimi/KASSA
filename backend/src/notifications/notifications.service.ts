import { ForbiddenException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { onLowStock, type LowStockItem } from '../inventory/low-stock-alerts';
import { RegisterPushDeviceDto } from './dto/push-device.dto';

type PushMessage = { to: string; title: string; body: string; sound: 'default'; channelId: string; data: Record<string, string> };
type PushTicket = { status: 'ok' | 'error'; message?: string; details?: { error?: string } };

// Push notifications go through Expo's push service, which hands them to
// Apple and Google. KASSA only stores the device token each phone gives it.
const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly logger = new Logger('Notifications');
  private static listening = false;
  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    // One listener for the life of the process, however many times the module is created (tests).
    if (NotificationsService.listening) return;
    NotificationsService.listening = true;
    onLowStock(event => this.lowStock(event));
  }

  /** Remembers this phone for the signed-in person. A phone belongs to whoever signed in on it last. */
  async register(userId: string, dto: RegisterPushDeviceDto) {
    const member = await this.prisma.businessMembership.findUnique({
      where: { businessId_userId: { businessId: dto.businessId, userId } }, select: { id: true },
    });
    if (!member) throw new ForbiddenException('Not a member of this business');
    await this.prisma.pushDevice.upsert({
      where: { token: dto.token },
      create: { token: dto.token, platform: dto.platform, userId, businessId: dto.businessId },
      update: { platform: dto.platform, userId, businessId: dto.businessId },
    });
    return { registered: true };
  }

  /** Called at sign-out. Only the person the phone is registered to can remove it. */
  async remove(userId: string, token: string) {
    const removed = await this.prisma.pushDevice.deleteMany({ where: { token, userId } });
    return { removed: removed.count > 0 };
  }

  /** Owners of the business are told on their phones when products reach their low-stock level. */
  private async lowStock(event: { businessId: string; businessName: string; branchId: string; branchName: string; items: LowStockItem[] }) {
    const devices = await this.prisma.pushDevice.findMany({
      where: {
        businessId: event.businessId,
        // Still an owner of this business right now, not merely when the phone registered.
        user: { memberships: { some: { businessId: event.businessId, role: { name: 'Owner' } } } },
      },
      select: { token: true },
      take: 50,
    });
    if (!devices.length) return;
    const first = event.items[0];
    const title = event.items.length === 1 ? 'Low stock: ' + first.name : 'Low stock: ' + event.items.length + ' products';
    const body = event.items.length === 1
      ? (first.stock <= 0 ? 'Out of stock' : first.stock + ' left') + ' in ' + event.branchName + '. Time to restock.'
      : event.items.slice(0, 3).map(item => item.name + ' (' + item.stock + ')').join(', ') +
        (event.items.length > 3 ? ' and ' + (event.items.length - 3) + ' more' : '') + ' in ' + event.branchName + '.';
    await this.send(devices.map(device => ({
      to: device.token, title: title.slice(0, 120), body: body.slice(0, 240), sound: 'default', channelId: 'stock',
      data: { type: 'low-stock', businessId: event.businessId, branchId: event.branchId },
    })));
  }

  private async send(messages: PushMessage[]): Promise<void> {
    try {
      const accessToken = process.env.EXPO_ACCESS_TOKEN?.trim();
      const response = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json',
          ...(accessToken ? { Authorization: 'Bearer ' + accessToken } : {}) },
        body: JSON.stringify(messages),
        // Short on purpose: this runs inside the sale's request, ahead of the alert email.
        signal: AbortSignal.timeout(2000),
      });
      if (!response.ok) { this.logger.warn('Push service answered ' + response.status); return; }
      const result = await response.json().catch(() => null) as { data?: PushTicket[] } | null;
      const tickets = Array.isArray(result?.data) ? result.data : [];
      // A phone that uninstalled the app or switched notifications off for good is forgotten.
      const gone = messages.filter((_, index) => tickets[index]?.status === 'error' &&
        tickets[index]?.details?.error === 'DeviceNotRegistered').map(message => message.to);
      if (gone.length) await this.prisma.pushDevice.deleteMany({ where: { token: { in: gone } } });
    } catch (error) {
      this.logger.warn('Push notification was not sent: ' + (error instanceof Error ? error.message : 'unknown error'));
    }
  }
}
