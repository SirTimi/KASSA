import { Logger } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { sendSmtpEmail, smtpConfig } from '../auth/smtp-email';

const logger = new Logger('LowStockAlerts');

/** An optional product expiry date: undefined = not sent, null = clear it. */
export function parseExpiryDate(value: string | undefined): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value.trim() === '') return null;
  const date = new Date(value + 'T00:00:00.000Z');
  // Rejects impossible dates such as 2027-02-31, which JavaScript would roll forward.
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) return undefined;
  return date;
}

export const dateOnly = (value: Date | null | undefined): string | null => value ? value.toISOString().slice(0, 10) : null;

export type LowStockItem = { productId: string; name: string; sku: string; stock: number; threshold: number };
/** Other ways of telling the owner (push notifications) plug in here. */
export type LowStockListener = (event: { businessId: string; businessName: string; branchId: string; branchName: string; items: LowStockItem[] }) => Promise<void>;
const listeners: LowStockListener[] = [];
export function onLowStock(listener: LowStockListener): void { listeners.push(listener); }

/**
 * Call after stock has changed for some products in a branch.
 *
 * A product that has just reached its low-stock level is alerted once: the
 * balance is stamped, and the stamp is cleared when stock goes back above the
 * level. Alerts are never allowed to fail or slow the sale that caused them
 * by more than a moment.
 */
export async function checkLowStock(
  prisma: PrismaService, input: { businessId: string; branchId: string; productIds: string[] },
): Promise<void> {
  const productIds = [...new Set(input.productIds)];
  if (!productIds.length) return;
  const work = (async () => {
    const balances = await prisma.stockBalance.findMany({
      where: { branchId: input.branchId, productId: { in: productIds }, product: { businessId: input.businessId, archivedAt: null } },
      select: { id: true, quantity: true, lowStockNotifiedAt: true,
        product: { select: { id: true, name: true, sku: true, lowStockThreshold: true } } },
    });
    const recovered = balances.filter(row => row.quantity > row.product.lowStockThreshold && row.lowStockNotifiedAt);
    if (recovered.length) {
      await prisma.stockBalance.updateMany({ where: { id: { in: recovered.map(row => row.id) } }, data: { lowStockNotifiedAt: null } });
    }
    const items: LowStockItem[] = [];
    for (const row of balances) {
      if (row.quantity > row.product.lowStockThreshold || row.lowStockNotifiedAt) continue;
      // Only the request that stamps the row alerts, so two sales at once cannot both send.
      const claimed = await prisma.stockBalance.updateMany({
        where: { id: row.id, lowStockNotifiedAt: null }, data: { lowStockNotifiedAt: new Date() },
      });
      if (claimed.count === 1) {
        items.push({ productId: row.product.id, name: row.product.name, sku: row.product.sku,
          stock: row.quantity, threshold: row.product.lowStockThreshold });
      }
    }
    if (!items.length) return;

    const [business, branch] = await Promise.all([
      prisma.business.findUnique({
        where: { id: input.businessId },
        select: { name: true, lowStockEmails: true,
          memberships: { where: { role: { name: 'Owner' } }, select: { user: { select: { email: true } } } } },
      }),
      prisma.branch.findUnique({ where: { id: input.branchId }, select: { name: true } }),
    ]);
    if (!business) return;
    const branchName = branch?.name ?? 'your branch';
    await Promise.allSettled(listeners.map(listener => listener({
      businessId: input.businessId, businessName: business.name, branchId: input.branchId, branchName, items,
    })));
    if (!business.lowStockEmails) return;
    let config: ReturnType<typeof smtpConfig>;
    try { config = smtpConfig(); } catch { return; } // Email is not set up on this server.
    const first = items[0];
    const subject = 'Low stock at ' + business.name + ': ' + first.name +
      (items.length > 1 ? ' and ' + (items.length - 1) + ' more' : '');
    const text = [
      'These products have reached their low-stock level in ' + branchName + ':', '',
      ...items.map(item => '- ' + item.name + ' (' + item.sku + '): ' +
        (item.stock <= 0 ? 'out of stock' : item.stock + ' left') + ', alert level ' + item.threshold),
      '', 'Restock them in KASSA under Products & Inventory.',
      'You get one alert each time a product drops to its level. To stop these emails, turn off low-stock emails in Settings > Notifications.',
    ].join('\n');
    for (const membership of business.memberships) {
      try { await sendSmtpEmail(config, membership.user.email, subject, text); }
      catch (error) { logger.warn('Low-stock email was not sent: ' + (error instanceof Error ? error.message : 'unknown error')); }
    }
  })().catch(error => { logger.warn('Low-stock check failed: ' + (error instanceof Error ? error.message : 'unknown error')); });
  // Wait briefly so the work normally finishes inside the request, but never hold a sale up for slow email.
  await Promise.race([work, new Promise<void>(resolve => { const timer = setTimeout(resolve, 2500); timer.unref?.(); })]);
}
