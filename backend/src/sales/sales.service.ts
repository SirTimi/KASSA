import { checkLowStock } from '../inventory/low-stock-alerts';
import { SaleDisputeDto, DISPUTE_REASONS } from './dto/sale-dispute.dto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { saleDiscountKobo } from './sale-discount';
import { PrismaService } from '../prisma/prisma.service';
import { requireBusinessPermission } from '../business-access';
import { CancelSaleDto, ReviewOfflineSaleDto, ConfirmCashDto, ConfirmMerchantPaymentDto, CreateSaleDto, OfflineCashSaleDto, RefundSaleDto, SalesExportQueryDto, SalesFilterQueryDto, SalesListQueryDto, SalesMineQueryDto, SalesPageQueryDto, ScanLookupQueryDto } from './dto/sales.dto';
import { Prisma } from '../generated/prisma/client';

function toKobo(value: string): bigint {
  if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(value)) throw new BadRequestException('Invalid product price');
  const [naira, fraction = ''] = value.split('.');
  return BigInt(naira) * 100n + BigInt(fraction.padEnd(2, '0'));
}
function money(value: bigint): string {
  return (value / 100n).toString() + '.' + (value % 100n).toString().padStart(2, '0');
}

const EXPORT_BATCH = 2000;
// Africa/Lagos is UTC+01:00 all year, so a Lagos calendar day starts at 23:00 UTC the day before.
function lagosDayStart(day: string): Date {
  const millis = Date.parse(day + 'T00:00:00Z');
  if (!Number.isFinite(millis) || new Date(millis).toISOString().slice(0, 10) !== day) {
    throw new BadRequestException('Invalid calendar date');
  }
  return new Date(millis - 3_600_000);
}
function lagosToday(): { start: Date; end: Date } {
  const start = lagosDayStart(new Date(Date.now() + 3_600_000).toISOString().slice(0, 10));
  return { start, end: new Date(start.getTime() + 86_400_000) };
}
// Real money received: paid, confirmed, and not a Paystack test payment.
const RECEIVED = {
  status: 'PAID' as const,
  payments: { some: { status: 'SUCCEEDED' as const } },
  NOT: { payments: { some: { provider: 'PAYSTACK_TEST' } } },
};

// An offline sale keeps the time the cashier recorded it. Without a limit a
// sale could be dated into any past period, so anything older is refused.
const OFFLINE_MAX_AGE_DAYS = 30;
const HELD_EVENT = 'offline.sale.held.for.review';
type ReviewReason = { code: string; message: string; productId?: string };
// Signals that stock moved between the check and the deduction; the caller retries.
class OfflineSyncRetry extends Error {}
type DiscountStore = Pick<PrismaService, 'businessMembership'>;

@Injectable()
export class SalesService {
  constructor(private readonly prisma: PrismaService) {}

  private readonly include = {
    cashier: { select: { fullName: true } },
    customer: { select: { fullName: true } },
    items: { select: {
      id: true, productId: true, productNameSnapshot: true, quantity: true, unitPrice: true, lineTotal: true,
    } },
    payments: { select: { id: true, reference: true, channel: true, status: true, confirmedAt: true, provider: true, providerReference: true } },
  } as const;

  private async checkAccess(userId: string, businessId: string, branchId: string,
    permission: 'Manage sales' | 'View transactions' = 'Manage sales') {
    await requireBusinessPermission(this.prisma, userId, businessId, permission, branchId);
  }

  /**
   * Discounts are an easy way to under-record a sale. Only the owner, or a
   * role granted "Apply discounts", may discount, and staff are held to the
   * business's maximum percentage. The owner is not limited.
   */
  private async requireDiscountAllowed(
    store: DiscountStore, userId: string, businessId: string, subtotalKobo: bigint, discountKobo: bigint,
  ) {
    if (discountKobo === 0n) return;
    const membership = await store.businessMembership.findUnique({
      where: { businessId_userId: { businessId, userId } },
      select: {
        role: { select: { name: true, permissions: true } },
        business: { select: { maxDiscountPercent: true } },
      },
    });
    if (!membership) throw new ForbiddenException('Not a member of this business');
    if (membership.role.name === 'Owner') return;
    const permissions = Array.isArray(membership.role.permissions) ? membership.role.permissions : [];
    if (!permissions.includes('Apply discounts')) {
      throw new ForbiddenException({
        code: 'DISCOUNT_NOT_PERMITTED',
        message: 'Your role cannot apply discounts. Ask the business owner.',
      });
    }
    const percent = membership.business.maxDiscountPercent;
    if (discountKobo * 100n > subtotalKobo * BigInt(percent)) {
      throw new ForbiddenException({
        code: 'DISCOUNT_ABOVE_LIMIT',
        message: 'Discounts above ' + percent + '% of the subtotal need the business owner.',
      });
    }
  }

  private serialize(sale: {
    id: string; reference: string; businessId: string; branchId: string; status: string;
    subtotal: { toString(): string }; discount: { toString(): string }; total: { toString(): string };
    currency: string; createdAt: Date; cashier: { fullName: string } | null;
    customerId: string | null; customerNameSnapshot: string | null; customer: { fullName: string } | null;
    items: { id: string; productId: string; productNameSnapshot: string; quantity: number; unitPrice: { toString(): string }; lineTotal: { toString(): string } }[];
    payments: { id: string; reference: string; channel: string; status: string; confirmedAt: Date | null; provider: string | null; providerReference: string | null }[];
  }) {
    return {
      id: sale.id, reference: sale.reference, businessId: sale.businessId, branchId: sale.branchId,
      status: sale.status, subtotal: sale.subtotal.toString(), discount: sale.discount.toString(),
      total: sale.total.toString(), currency: sale.currency, createdAt: sale.createdAt.toISOString(),
      cashier: sale.cashier?.fullName ?? 'Business owner',
      customerId: sale.customerId, customer: sale.customerNameSnapshot ?? sale.customer?.fullName ?? null,
      items: sale.items.map((item) => ({
        id: item.id, productId: item.productId, name: item.productNameSnapshot,
        quantity: item.quantity, unitPrice: item.unitPrice.toString(), lineTotal: item.lineTotal.toString(),
      })),
      payments: sale.payments.map((payment) => ({
        id: payment.id, reference: payment.reference, channel: payment.channel,
        status: payment.status, confirmedAt: payment.confirmedAt?.toISOString() ?? null,
        provider: payment.provider, providerReference: payment.providerReference,
      })),
    };
  }

  // Minimal checkout catalogue: no supplier cost, private product notes,
  // restocking permissions or customer records are exposed to cashiers.
  async catalog(userId: string, query: SalesListQueryDto) {
    await this.checkAccess(userId, query.businessId, query.branchId);
    const products = await this.prisma.product.findMany({
      where: { businessId: query.businessId, archivedAt: null },
      select: {
        id: true, name: true, sku: true, barcode: true, categoryId: true,
        sellingPrice: true, lowStockThreshold: true, imageObject: true, imageUpdatedAt: true,
        category: { select: { name: true } },
        stock: {
          where: { branchId: query.branchId },
          select: { quantity: true },
        },
      },
      orderBy: { name: 'asc' },
    });
    return products.map((product) => {
      const quantity = product.stock[0]?.quantity ?? 0;
      return {
        id: product.id,
        name: product.name,
        sku: product.sku,
        barcode: product.barcode,
        categoryId: product.categoryId,
        category: product.category?.name ?? 'Uncategorised',
        price: product.sellingPrice.toString(),
        costPrice: null,
        stock: quantity,
        lowStockThreshold: product.lowStockThreshold,
        imageVersion: product.imageObject && product.imageUpdatedAt ? String(product.imageUpdatedAt.valueOf()) : null,
        status: quantity === 0 ? 'Out of stock'
          : quantity <= product.lowStockThreshold ? 'Low stock' : 'In stock',
      };
    });
  }

  async lookupProduct(userId: string, query: ScanLookupQueryDto) {
    // Permission and active assigned-branch checks apply before any lookup.
    await this.checkAccess(userId, query.businessId, query.branchId);
    const code = query.code.trim();
    if (!code || code.length > 100) throw new BadRequestException('Enter a valid product barcode or SKU');
    // UPC-A (12 digits) can be decoded by some camera readers as EAN-13
    // with a leading zero. Look up both representations without removing
    // significant zeroes from the original scanned string.
    const barcodes = [code];
    if (/^\d{12}$/.test(code)) barcodes.push('0' + code);
    if (/^0\d{12}$/.test(code)) barcodes.push(code.slice(1));
    const matches = await this.prisma.product.findMany({
      where: {
        businessId: query.businessId,
        archivedAt: null,
        OR: [
          { barcode: { in: barcodes } },
          { sku: { equals: code, mode: 'insensitive' } },
        ],
      },
      select: {
        id: true, name: true, sku: true, barcode: true, sellingPrice: true,
        lowStockThreshold: true,
        category: { select: { name: true } },
        stock: {
          where: { branchId: query.branchId },
          select: { quantity: true },
        },
      },
      take: 2,
    });
    if (!matches.length) throw new NotFoundException('No product matches this barcode or SKU in your business');
    if (matches.length > 1) throw new ConflictException('More than one product matches this code. Resolve the duplicate SKU/barcode first');
    const product = matches[0];
    const quantity = product.stock[0]?.quantity ?? 0;
    return {
      id: product.id, name: product.name, sku: product.sku, barcode: product.barcode,
      category: product.category?.name ?? 'Uncategorised',
      price: product.sellingPrice.toString(),
      stock: quantity,
      status: quantity === 0 ? 'Out of stock'
        : quantity <= product.lowStockThreshold ? 'Low stock' : 'In stock',
    };
  }

  /** Checkout can show the owner's receiving instructions, without banking credentials. */
  async merchantReceivingAccounts(userId: string, query: SalesListQueryDto) {
    await this.checkAccess(userId, query.businessId, query.branchId);
    return this.prisma.merchantBankAccount.findMany({
      where: { businessId: query.businessId },
      select: { id: true, bankName: true, accountNumber: true, accountName: true, isDefault: true },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
  }

  /**
   * Reports ONLY independently supported facts. No bank-feed/POS integration
   * is configured by registering an account number, so never invent receipt.
   */
  async merchantVerificationStatus(userId: string, saleId: string) {
    const sale = await this.getOne(userId, saleId);
    const payment = sale.payments[0];
    if (sale.status === 'PAID' && payment?.status === 'SUCCEEDED') {
      return {
        status: ['MERCHANT_ATTESTED', 'OFFLINE_MERCHANT_ATTESTED'].includes(payment?.provider ?? '') || payment?.channel === 'CASH'
          ? 'STAFF_CONFIRMED' : payment?.provider === 'PAYSTACK_TEST' ? 'HISTORICAL_TEST' : 'PAID',
        saleStatus: sale.status, paymentStatus: payment.status,
        independentlyVerified: false,
        detail: 'Check the payment provenance. KASSA has no connected merchant bank feed.',
      };
    }
    return {
      status: 'NOT_CONNECTED',
      saleStatus: sale.status, paymentStatus: payment?.status ?? 'UNKNOWN',
      independentlyVerified: false,
      detail: 'No bank or POS notification provider is connected to KASSA for this business. Manually confirm against the merchant records.',
    };
  }

  async create(userId: string, dto: CreateSaleDto) {
    await this.checkAccess(userId, dto.businessId, dto.branchId, 'Manage sales');
    const ids = dto.items.map((line) => line.productId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Duplicate product in sale');
    const reference = 'KSA-' + dto.clientRequestId.replace(/-/g, '');
    const existing = await this.prisma.sale.findUnique({ where: { reference }, include: this.include });
    if (existing) {
      if (existing.businessId !== dto.businessId || existing.branchId !== dto.branchId || existing.cashierId !== userId ||
          toKobo(existing.discount.toString()) !== saleDiscountKobo(toKobo(existing.subtotal.toString()), dto.discountAmount) ||
          existing.payments[0]?.channel !== dto.channel || existing.items.length !== dto.items.length ||
          existing.customerId !== (dto.customerId ?? null) ||
          (existing.customerNameSnapshot ?? null) !== (dto.customerName?.trim() || null) ||
          dto.items.some((line) => !existing.items.some((item) =>
            line.productId === item.productId && line.quantity === item.quantity))) {
        throw new ConflictException('This request ID belongs to another sale');
      }
      return this.serialize(existing);
    }
    if (dto.customerId) {
      const customer = await this.prisma.customer.findFirst({
        where: { id: dto.customerId, businessId: dto.businessId }, select: { id: true },
      });
      if (!customer) throw new BadRequestException('Customer not found in this business');
    }
    const products = await this.prisma.product.findMany({
      where: { businessId: dto.businessId, id: { in: ids }, archivedAt: null },
      select: { id: true, name: true, sellingPrice: true, costPrice: true, stock: {
        where: { branchId: dto.branchId }, select: { quantity: true },
      } },
    });
    if (products.length !== ids.length) throw new BadRequestException('Product not found in this business');
    const productMap = new Map(products.map((product) => [product.id, product]));
    const lines = dto.items.map((item) => {
      const product = productMap.get(item.productId);
      if (!product) throw new BadRequestException('Product not found');
      if ((product.stock[0]?.quantity ?? 0) < item.quantity)
        throw new ConflictException('Insufficient stock for ' + product.name);
      const unitPrice = toKobo(product.sellingPrice.toString());
      return {
        productId: product.id, productNameSnapshot: product.name,
        quantity: item.quantity, unitPrice: money(unitPrice), unitCostSnapshot: product.costPrice,
        lineTotal: money(unitPrice * BigInt(item.quantity)),
        totalKobo: unitPrice * BigInt(item.quantity),
      };
    });
    const totalKobo = lines.reduce((sum, item) => sum + item.totalKobo, 0n);
    if (totalKobo <= 0n || totalKobo > 99_999_999_999_999n)
      throw new BadRequestException('Sale total outside supported range');
    const discountKobo = saleDiscountKobo(totalKobo, dto.discountAmount);
    await this.requireDiscountAllowed(this.prisma, userId, dto.businessId, totalKobo, discountKobo);
    const total = money(totalKobo - discountKobo);
    try {
      const sale = await this.prisma.sale.create({
        data: {
          reference, businessId: dto.businessId, branchId: dto.branchId,
          cashierId: userId, customerId: dto.customerId ?? null,
          customerNameSnapshot: dto.customerName?.trim() || null,
          status: 'PENDING_PAYMENT', subtotal: money(totalKobo), discount: money(discountKobo), total,
          items: { create: lines.map((line) => ({
            productId: line.productId, productNameSnapshot: line.productNameSnapshot,
            quantity: line.quantity, unitPrice: line.unitPrice, unitCostSnapshot: line.unitCostSnapshot, lineTotal: line.lineTotal,
          })) },
          payments: { create: {
            reference: 'PAY-' + randomUUID(), businessId: dto.businessId,
            channel: dto.channel, status: 'PENDING', amount: total,
          } },
        },
        include: this.include,
      });
      return this.serialize(sale);
    } catch (error: unknown) {
      if ((error as { code?: string })?.code === 'P2002') {
        throw new ConflictException('Duplicate sale request. Check transactions before retrying.');
      }
      throw error;
    }
  }

  async dashboard(userId: string, query: SalesListQueryDto) {
    // Only this cashier's sales activity; never business-wide revenue.
    await requireBusinessPermission(this.prisma, userId, query.businessId, 'View dashboard', query.branchId);

    // Africa/Lagos is UTC+01:00 year-round. Use an explicit Lagos day boundary,
    // independent of Render's server timezone or the cashier's phone timezone.
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date());
    const datePart = (name: string) => Number(parts.find(part => part.type === name)?.value);
    const year = datePart('year');
    const month = datePart('month');
    const day = datePart('day');
    const start = new Date(Date.UTC(year, month - 1, day) - 60 * 60 * 1000);
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);

    const scope = {
      businessId: query.businessId,
      branchId: query.branchId,
      cashierId: userId,
    };
    const paidToday = {
      ...scope,
      createdAt: { gte: start, lt: end },
      status: 'PAID' as const,
      payments: { some: { status: 'SUCCEEDED' as const } },
    };

    const [paidCount, received, testCount, recent] = await Promise.all([
      this.prisma.sale.count({ where: paidToday }),
      this.prisma.sale.aggregate({
        // Paystack test payments can be successful, but are not real money received.
        where: {
          ...paidToday,
          NOT: { payments: { some: { provider: 'PAYSTACK_TEST' } } },
        },
        _sum: { total: true },
      }),
      this.prisma.sale.count({
        where: { ...paidToday, payments: { some: { status: 'SUCCEEDED', provider: 'PAYSTACK_TEST' } } },
      }),
      this.prisma.sale.findMany({
        where: scope,
        orderBy: { createdAt: 'desc' },
        take: 3,
        select: {
          id: true, reference: true, createdAt: true, status: true, total: true,
          items: { select: { quantity: true } },
          payments: { take: 1, select: { channel: true, provider: true, status: true } },
        },
      }),
    ]);

    return {
      scope: { businessId: query.businessId, branchId: query.branchId, timezone: 'Africa/Lagos' },
      today: {
        paidSales: paidCount,
        amountReceived: received._sum.total?.toString() ?? '0.00',
        testSales: testCount,
      },
      recentSales: recent.map(sale => ({
        id: sale.id,
        reference: sale.reference,
        createdAt: sale.createdAt.toISOString(),
        status: sale.status,
        total: sale.total.toString(),
        itemCount: sale.items.reduce((count, item) => count + item.quantity, 0),
        channel: sale.payments[0]?.channel ?? null,
        testMode: sale.payments[0]?.provider === 'PAYSTACK_TEST',
      })),
    };
  }

  async list(userId: string, query: SalesListQueryDto) {
    await this.checkAccess(userId, query.businessId, query.branchId, 'View transactions');
    const sales = await this.prisma.sale.findMany({
      where: { businessId: query.businessId, branchId: query.branchId },
      include: this.include, orderBy: { createdAt: 'desc' }, take: 100,
    });
    return sales.map((sale) => this.serialize(sale));
  }

  /** Turns the list filters into one database condition, always inside the caller's branch. */
  private salesWhere(query: SalesFilterQueryDto): Prisma.SaleWhereInput {
    const and: Prisma.SaleWhereInput[] = [];
    const from = query.from ? lagosDayStart(query.from) : null;
    const until = query.to ? new Date(lagosDayStart(query.to).getTime() + 86_400_000) : null;
    if (from && until && until <= from) throw new BadRequestException('The end date is before the start date');
    if (from || until) and.push({ createdAt: { ...(from ? { gte: from } : {}), ...(until ? { lt: until } : {}) } });
    const q = query.q?.trim();
    if (q) {
      const contains = { contains: q, mode: 'insensitive' as const };
      and.push({ OR: [
        { reference: contains }, { customerNameSnapshot: contains },
        { customer: { fullName: contains } }, { cashier: { fullName: contains } },
      ] });
    }
    if (query.channel) and.push({ payments: { some: { channel: query.channel } } });
    const failed = { payments: { some: { status: 'FAILED' as const } } };
    if (query.status === 'SUCCESS') and.push({ status: 'PAID' });
    else if (query.status === 'PENDING') and.push({ status: { in: ['PENDING_PAYMENT', 'DRAFT'] }, NOT: failed });
    else if (query.status === 'FAILED') and.push(failed);
    else if (query.status === 'CANCELLED') and.push({ status: 'CANCELLED' });
    else if (query.status === 'REFUNDED') and.push({ status: { in: ['REFUNDED', 'PARTIALLY_REFUNDED'] } });
    else if (query.status === 'NEEDS_REVIEW') and.push({ status: 'NEEDS_REVIEW' });
    return { businessId: query.businessId, branchId: query.branchId, AND: and };
  }

  /**
   * One page of the branch's sales, searched and filtered in the database, with
   * totals worked out over every matching sale rather than the rows on screen.
   */
  async page(userId: string, query: SalesPageQueryDto) {
    await this.checkAccess(userId, query.businessId, query.branchId, 'View transactions');
    const where = this.salesWhere(query);
    const pageSize = query.pageSize ?? 25;
    const page = query.page ?? 1;
    const [total, sales, received, pending, failed] = await Promise.all([
      this.prisma.sale.count({ where }),
      this.prisma.sale.findMany({
        where, include: this.include,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize, take: pageSize,
      }),
      this.prisma.sale.aggregate({ where: { AND: [where, RECEIVED] }, _count: { _all: true }, _sum: { total: true } }),
      this.prisma.sale.count({ where: { AND: [where, {
        status: { in: ['PENDING_PAYMENT', 'DRAFT'] }, NOT: { payments: { some: { status: 'FAILED' } } },
      }] } }),
      this.prisma.sale.count({ where: { AND: [where, { payments: { some: { status: 'FAILED' } } }] } }),
    ]);
    return {
      items: sales.map((sale) => this.serialize(sale)),
      page, pageSize, total, pages: Math.max(1, Math.ceil(total / pageSize)),
      summary: {
        received: received._sum.total?.toString() ?? '0.00',
        successful: received._count._all, pending, failed,
      },
    };
  }

  /**
   * The same filtered sales in batches for a download. The caller repeats the
   * request with "after" set to the previous "next" until it is null, so an
   * export is complete however many sales there are.
   */
  async exportBatch(userId: string, query: SalesExportQueryDto) {
    await this.checkAccess(userId, query.businessId, query.branchId, 'View transactions');
    const where = this.salesWhere(query);
    if (query.after && !(await this.prisma.sale.findFirst({
      where: { id: query.after, businessId: query.businessId, branchId: query.branchId }, select: { id: true },
    }))) throw new BadRequestException('Export position is no longer valid. Start the export again.');
    const sales = await this.prisma.sale.findMany({
      where, include: this.include,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(query.after ? { cursor: { id: query.after }, skip: 1 } : {}),
      take: EXPORT_BATCH + 1,
    });
    const batch = sales.slice(0, EXPORT_BATCH);
    return {
      items: batch.map((sale) => this.serialize(sale)),
      next: sales.length > EXPORT_BATCH ? batch[batch.length - 1].id : null,
    };
  }

  /** Branch-wide figures for today (Africa/Lagos), counted in the database. */
  async branchToday(userId: string, query: SalesListQueryDto) {
    await this.checkAccess(userId, query.businessId, query.branchId, 'View transactions');
    const { start, end } = lagosToday();
    const scope = { businessId: query.businessId, branchId: query.branchId, createdAt: { gte: start, lt: end } };
    const [received, all] = await Promise.all([
      this.prisma.sale.aggregate({ where: { ...scope, ...RECEIVED }, _count: { _all: true }, _sum: { total: true } }),
      this.prisma.sale.count({ where: scope }),
    ]);
    return {
      scope: { businessId: query.businessId, branchId: query.branchId, timezone: 'Africa/Lagos' },
      today: {
        paidSales: received._count._all,
        amountReceived: received._sum.total?.toString() ?? '0.00',
        allSales: all,
      },
    };
  }

  // Only sales created by this cashier, within their authorised branch.
  // Keeps the mobile "My sales" view distinct from the business-wide list.
  async mine(userId: string, query: SalesMineQueryDto) {
    await this.checkAccess(userId, query.businessId, query.branchId);
    const sales = await this.prisma.sale.findMany({
      where: {
        businessId: query.businessId,
        branchId: query.branchId,
        cashierId: userId,
      },
      include: this.include,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: ((query.page ?? 1) - 1) * 100,
      take: 100,
    });
    return sales.map((sale) => this.serialize(sale));
  }

  async getOne(userId: string, id: string) {
    const sale = await this.prisma.sale.findUnique({ where: { id }, include: this.include });
    if (!sale) throw new NotFoundException('Sale not found');
    // View transactions permits branch history. Sales-only staff may inspect
    // their own checkout, but not other cashiers' sales.
    if (sale.cashierId === userId) {
      try {
        await this.checkAccess(userId, sale.businessId, sale.branchId, 'Manage sales');
      } catch (cause) {
        if (!(cause instanceof ForbiddenException)) throw cause;
        await this.checkAccess(userId, sale.businessId, sale.branchId, 'View transactions');
      }
    } else {
      await this.checkAccess(userId, sale.businessId, sale.branchId, 'View transactions');
    }
    return this.withReview(sale);
  }

  /**
   * Transactions that staff reported to KASSA support in the last 90 days.
   * The report itself still goes to support; this is how the business sees
   * what its own staff raised.
   */
  async disputes(userId: string, query: SalesListQueryDto) {
    await this.checkAccess(userId, query.businessId, query.branchId, 'View transactions');
    const rows = await this.prisma.saleDispute.findMany({
      where: {
        createdAt: { gte: new Date(Date.now() - 90 * 86_400_000) },
        sale: { businessId: query.businessId, branchId: query.branchId },
      },
      orderBy: { createdAt: 'desc' }, take: 100,
      select: {
        id: true, reason: true, description: true, createdAt: true,
        requester: { select: { fullName: true } },
        sale: { select: { id: true, reference: true, total: true, status: true, createdAt: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id, reason: row.reason, description: row.description, reportedAt: row.createdAt,
      reportedBy: row.requester.fullName,
      sale: { id: row.sale.id, reference: row.sale.reference, total: row.sale.total.toString(),
        status: row.sale.status, createdAt: row.sale.createdAt },
    }));
  }

  async getDispute(userId: string, id: string) {
    const sale = await this.getOne(userId, id);
    await this.checkAccess(userId, sale.businessId, sale.branchId, 'View transactions');
    const dispute = await this.prisma.saleDispute.findUnique({
      where: { saleId: id },
      select: { id: true, saleId: true, reason: true, description: true, createdAt: true },
    });
    return { dispute };
  }

  async submitDispute(userId: string, id: string, dto: SaleDisputeDto) {
    const sale = await this.getOne(userId, id);
    await this.checkAccess(userId, sale.businessId, sale.branchId, 'View transactions');
    const description = dto.description.trim();
    if (!DISPUTE_REASONS.includes(dto.reason) || !description || description.length > 700) throw new BadRequestException('Select a reason and describe the issue in up to 700 characters');
    if (sale.status === 'DRAFT') throw new BadRequestException('Complete checkout before reporting a transaction');
    try {
      return await this.prisma.$transaction(async tx => {
        const dispute = await tx.saleDispute.create({
          data: { saleId: id, requesterId: userId, reason: dto.reason, description },
          select: { id: true, saleId: true, reason: true, description: true, createdAt: true },
        });
        const thread = await tx.supportThread.upsert({ where: { userId }, create: { userId, status: 'OPEN' }, update: { status: 'OPEN' } });
        await tx.supportMessage.create({
          data: { threadId: thread.id, authorId: userId, body: 'Transaction dispute: ' + sale.reference + '\nCase: ' + dispute.id + '\nReason: ' + dto.reason + '\n' + description },
        });
        return { dispute };
      });
    } catch (cause) {
      if ((cause as { code?: string })?.code === 'P2002') {
        const existing = await this.getDispute(userId, id);
        if (existing.dispute && existing.dispute.reason === dto.reason && existing.dispute.description === description) return existing;
        throw new ConflictException('A dispute already exists for this transaction. Follow up with KASSA Support.');
      }
      throw cause;
    }
  }

  /**
   * Abandon a sale that was never paid. Stock is only deducted when payment
   * is confirmed, so there is nothing to put back.
   */
  async cancel(userId: string, id: string, dto: CancelSaleDto) {
    const sale = await this.prisma.sale.findUnique({ where: { id }, include: this.include });
    if (!sale) throw new NotFoundException('Sale not found');
    await this.checkAccess(userId, sale.businessId, sale.branchId, 'Manage sales');
    if (sale.status === 'CANCELLED') return this.serialize(sale);
    const payment = sale.payments[0];
    if (sale.status !== 'PENDING_PAYMENT' || sale.payments.length !== 1 ||
        payment.status !== 'PENDING' || payment.provider !== null) {
      throw new ConflictException('Only a sale still awaiting payment can be cancelled. Refund a paid sale instead.');
    }
    const reason = dto.reason?.trim() || null;
    await this.prisma.$transaction(async (tx) => {
      // The same claim is used by payment confirmation, so a sale cannot be
      // both confirmed and cancelled.
      const claim = await tx.sale.updateMany({
        where: { id: sale.id, status: 'PENDING_PAYMENT' }, data: { status: 'CANCELLED' },
      });
      if (claim.count !== 1) throw new ConflictException('Sale was already processed');
      const closed = await tx.payment.updateMany({
        where: { id: payment.id, status: 'PENDING', provider: null }, data: { status: 'CANCELLED' },
      });
      if (closed.count !== 1) throw new ConflictException('Payment was already processed');
      await tx.paymentEvent.create({
        data: {
          paymentId: payment.id, providerEventId: 'cancelled-' + sale.id,
          eventType: 'sale.cancelled.by.staff',
          payload: { cancelledByUserId: userId, cancelledAt: new Date().toISOString(), reason },
        },
      });
    });
    const updated = await this.prisma.sale.findUnique({ where: { id }, include: this.include });
    return this.serialize(updated!);
  }

  /**
   * Record a full refund of a paid sale. KASSA does not move money: the
   * business returns it to the customer and this keeps the books honest.
   * The sale leaves revenue (reports count PAID sales only) and, when the
   * goods came back in sellable condition, the items return to stock.
   */
  async refund(userId: string, id: string, dto: RefundSaleDto) {
    const reason = dto.reason.trim();
    if (!reason) throw new BadRequestException('Enter the reason for this refund');
    const sale = await this.prisma.sale.findUnique({ where: { id }, include: this.include });
    if (!sale) throw new NotFoundException('Sale not found');
    await requireBusinessPermission(this.prisma, userId, sale.businessId, 'Refund sales', sale.branchId);
    if (sale.status === 'REFUNDED') return this.serialize(sale);
    const payment = sale.payments[0];
    if (sale.status !== 'PAID' || sale.payments.length !== 1 || payment.status !== 'SUCCEEDED') {
      throw new ConflictException('Only a paid sale can be refunded. Cancel a sale that is still awaiting payment.');
    }
    if (payment.provider === 'PAYSTACK_TEST') {
      throw new ConflictException('Historical test payments cannot be refunded');
    }
    await this.prisma.$transaction(async (tx) => {
      const claim = await tx.sale.updateMany({
        where: { id: sale.id, status: 'PAID' }, data: { status: 'REFUNDED' },
      });
      if (claim.count !== 1) throw new ConflictException('Sale was already processed');
      const reversed = await tx.payment.updateMany({
        where: { id: payment.id, status: 'SUCCEEDED' }, data: { status: 'REFUNDED' },
      });
      if (reversed.count !== 1) throw new ConflictException('Payment was already processed');
      if (dto.restock) {
        // An offline sale the owner approved may have taken less stock than was
        // sold (stock never goes below zero). Return only what was taken.
        const approval = await tx.paymentEvent.findUnique({
          where: { paymentId_providerEventId: { paymentId: payment.id, providerEventId: 'offline-review-' + sale.id } },
          select: { payload: true },
        });
        const shortfall = approval?.payload && typeof approval.payload === 'object' && !Array.isArray(approval.payload)
          ? (approval.payload as { stockShortfall?: unknown }).stockShortfall : null;
        const neverTaken = new Map<string, number>(Array.isArray(shortfall)
          ? (shortfall as { productId: string; missing: number }[]).map((row) => [row.productId, Number(row.missing) || 0])
          : []);
        for (const item of [...sale.items].sort((a, b) => a.productId.localeCompare(b.productId))) {
          const quantity = item.quantity - (neverTaken.get(item.productId) ?? 0);
          if (quantity <= 0) continue;
          const restored = await tx.stockBalance.updateMany({
            where: { productId: item.productId, branchId: sale.branchId },
            data: { quantity: { increment: quantity } },
          });
          if (restored.count !== 1) {
            await tx.stockBalance.create({
              data: { productId: item.productId, branchId: sale.branchId, quantity },
            });
          }
          await tx.stockMovement.create({
            data: { productId: item.productId, branchId: sale.branchId, delta: quantity,
              reason: 'SALE_REVERSAL', reference: sale.reference, note: 'Refund: ' + reason },
          });
        }
      }
      const refundedAt = new Date();
      await tx.paymentEvent.create({
        data: {
          paymentId: payment.id, providerEventId: 'refunded-' + sale.id,
          eventType: 'sale.refunded.by.staff',
          payload: { refundedByUserId: userId, refundedAt: refundedAt.toISOString(), reason,
            amount: sale.total.toString(), restocked: dto.restock,
            fundsProcessedByKassa: false },
        },
      });
    });
    await this.afterStockChange(id);
    const updated = await this.prisma.sale.findUnique({ where: { id }, include: this.include });
    return this.serialize(updated!);
  }

  async confirmCash(userId: string, id: string, dto: ConfirmCashDto) {
    if (dto.cashReceived !== true) throw new BadRequestException('Confirm that physical cash was received');
    const sale = await this.prisma.sale.findUnique({ where: { id }, include: this.include });
    if (!sale) throw new NotFoundException('Sale not found');
    await this.checkAccess(userId, sale.businessId, sale.branchId, 'Manage sales');
    if (sale.status === 'PAID' && sale.payments.some((p) => p.channel === 'CASH' && p.status === 'SUCCEEDED')) {
      return this.serialize(sale);
    }
    if (sale.status !== 'PENDING_PAYMENT' || sale.payments.length !== 1 ||
        sale.payments[0].channel !== 'CASH' || sale.payments[0].status !== 'PENDING')
      throw new ConflictException('Only pending cash sales can be confirmed here');

    await this.prisma.$transaction(async (tx) => {
      const claim = await tx.sale.updateMany({
        where: { id: sale.id, status: 'PENDING_PAYMENT' }, data: { status: 'PAID' },
      });
      if (claim.count !== 1) throw new ConflictException('Sale is already being processed');
      // Lock stock balance rows in a stable order when concurrent sales share products.
      for (const item of [...sale.items].sort((a, b) => a.productId.localeCompare(b.productId))) {
        const stock = await tx.stockBalance.updateMany({
          where: { productId: item.productId, branchId: sale.branchId, quantity: { gte: item.quantity } },
          data: { quantity: { decrement: item.quantity } },
        });
        if (stock.count !== 1) throw new ConflictException('Insufficient stock for ' + item.productNameSnapshot);
        await tx.stockMovement.create({
          data: { productId: item.productId, branchId: sale.branchId,
            delta: -item.quantity, reason: 'SALE', reference: sale.reference },
        });
      }
      const paidAt = new Date();
      await tx.payment.update({
        where: { id: sale.payments[0].id },
        data: { status: 'SUCCEEDED', confirmedAt: paidAt },
      });
      await tx.paymentEvent.create({
        data: {
          paymentId: sale.payments[0].id,
          providerEventId: 'cashier-cash-' + sale.id,
          eventType: 'merchant.cash.received.by.staff',
          payload: {
            confirmedByUserId: userId,
            confirmedAt: paidAt.toISOString(),
            channel: 'CASH',
            independentlyVerifiedByKassa: false,
            fundsProcessedByKassa: false,
          },
        },
      });
    });

    await this.afterStockChange(id);
    return this.getOne(userId, id);
  }

  /**
   * Records an authorised cashier's confirmation that money reached the
   * BUSINESS directly. KASSA neither processes customer funds nor asserts
   * independent verification of a bank/POS provider. Retain who, when and
   * what was checked in an immutable PaymentEvent audit trail.
   */
  async confirmMerchantPayment(userId: string, id: string, dto: ConfirmMerchantPaymentDto) {
    if (dto.confirmedReceived !== true) {
      throw new BadRequestException('Confirm receipt into the merchant account or successful POS record');
    }
    const note = dto.verificationNote?.trim() || null;
    const externalRef = dto.externalReference?.trim() || null;
    if (note && note.length > 300) throw new BadRequestException('Invalid verification note');
    if (externalRef && externalRef.length > 100) throw new BadRequestException('Invalid payment reference');
    const sale = await this.prisma.sale.findUnique({ where: { id }, include: this.include });
    if (!sale) throw new NotFoundException('Sale not found');
    await this.checkAccess(userId, sale.businessId, sale.branchId, 'Manage sales');
    const payment = sale.payments[0];
    const merchantChannels = ['BANK_TRANSFER', 'POS', 'CARD'];
    if (!payment || sale.payments.length !== 1 || !merchantChannels.includes(payment.channel)) {
      throw new ConflictException('Only bank transfer, POS or card payments to the business can be confirmed here');
    }
    if (sale.status === 'PAID' && payment.status === 'SUCCEEDED' &&
        payment.provider === 'MERCHANT_ATTESTED') return this.serialize(sale);
    if (sale.status !== 'PENDING_PAYMENT' || payment.status !== 'PENDING' ||
        payment.provider !== null || payment.providerReference !== null) {
      throw new ConflictException('This payment cannot be manually confirmed. Check for an existing or provider-managed transaction.');
    }
    if (dto.bankAccountId) {
      if (payment.channel !== 'BANK_TRANSFER') {
        throw new BadRequestException('Receiving bank selection is only valid for bank transfers');
      }
      const account = await this.prisma.merchantBankAccount.findFirst({
        where: { id: dto.bankAccountId, businessId: sale.businessId },
        select: { id: true },
      });
      if (!account) throw new BadRequestException('Selected business receiving account was not found');
    }
    await this.prisma.$transaction(async tx => {
      const claim = await tx.sale.updateMany({
        where: { id: sale.id, status: 'PENDING_PAYMENT' },
        data: { status: 'PAID' },
      });
      if (claim.count !== 1) throw new ConflictException('Sale was already processed');
      for (const item of [...sale.items].sort((a, b) => a.productId.localeCompare(b.productId))) {
        const stock = await tx.stockBalance.updateMany({
          where: { productId: item.productId, branchId: sale.branchId, quantity: { gte: item.quantity } },
          data: { quantity: { decrement: item.quantity } },
        });
        if (stock.count !== 1) throw new ConflictException('Insufficient stock for ' + item.productNameSnapshot);
        await tx.stockMovement.create({
          data: { productId: item.productId, branchId: sale.branchId, delta: -item.quantity,
            reason: 'SALE', reference: sale.reference },
        });
      }
      const paidAt = new Date();
      const updated = await tx.payment.updateMany({
        where: { id: payment.id, status: 'PENDING', provider: null },
        data: { status: 'SUCCEEDED', confirmedAt: paidAt, provider: 'MERCHANT_ATTESTED' },
      });
      if (updated.count !== 1) throw new ConflictException('Payment is already processed');
      await tx.paymentEvent.create({
        data: {
          paymentId: payment.id, providerEventId: 'merchant-attested-' + sale.id,
          eventType: 'merchant.payment.confirmed.by.staff',
          payload: { confirmedByUserId: userId, confirmedAt: paidAt.toISOString(),
            channel: payment.channel,
            verificationMethod: payment.channel === 'BANK_TRANSFER'
              ? 'CASHIER_CHECKED_MERCHANT_BANK_CREDIT' : 'CASHIER_CHECKED_POS_TERMINAL',
            verificationNote: note, externalReference: externalRef,
            bankAccountId: dto.bankAccountId ?? null,
            independentlyVerifiedByKassa: false, fundsProcessedByKassa: false },
        },
      });
    });
    await this.afterStockChange(id);
    return this.getOne(userId, id);
  }

  /**
   * Cash has already been collected offline. Sync the whole transaction in a
   * single SERIALIZABLE database transaction. Never trust client-side prices
   * or stock as current cloud truth, never turn a conflict into a paid sale.
   */
  async syncOfflineCash(userId: string, dto: OfflineCashSaleDto) {
    if (dto.expectedUserId && dto.expectedUserId !== userId) throw new ConflictException({ code: 'OFFLINE_IDENTITY_CHANGED', message: 'Sign in as the original cashier before synchronizing this sale.' });
    await this.checkAccess(userId, dto.businessId, dto.branchId, 'Manage sales');
    const channel = dto.channel ?? 'CASH';
    if (channel === 'CASH' && dto.cashReceived !== true) {
      throw new BadRequestException('Cashier must confirm cash was received');
    }
    if (channel !== 'CASH' && dto.confirmedReceived !== true) {
      throw new BadRequestException('Cashier must confirm merchant bank/POS receipt independently');
    }
    const customerName = dto.customerName?.trim() || null;
    const provider = channel === 'CASH' ? 'OFFLINE_CASH' : 'OFFLINE_MERCHANT_ATTESTED';
    const recordedAt = new Date(dto.recordedAt);
    if (!Number.isFinite(recordedAt.getTime()) ||
      recordedAt.getTime() > Date.now() + 5 * 60_000 ||
      recordedAt.getTime() < 0) {
      throw new BadRequestException('Offline sale date is invalid or in the future');
    }
    // A sale older than the limit is not booked automatically. It is held for
    // the owner instead of being left on the device with no way forward.
    const tooOld = recordedAt.getTime() < Date.now() - OFFLINE_MAX_AGE_DAYS * 86_400_000;
    const ids = dto.items.map((item) => item.productId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Duplicate product in offline sale');

    const reference = 'KSO-' + dto.clientRequestId.replace(/-/g, '');
    // The same device ID must always describe the same sale. Whatever state the
    // saved sale is in now (paid, held, rejected, refunded) is returned as-is,
    // so a retry never creates a second sale.
    const verifyExisting = (saved: Awaited<ReturnType<SalesService['getOfflineExisting']>>) => {
      if (!saved) return null;
      if (saved.businessId !== dto.businessId || saved.branchId !== dto.branchId ||
        saved.cashierId !== userId || saved.createdAt.getTime() !== recordedAt.getTime() ||
        saved.payments.length !== 1 || saved.payments[0].channel !== channel ||
        saved.payments[0].provider !== provider ||
        (saved.customerNameSnapshot ?? null) !== customerName ||
         toKobo(saved.discount.toString()) !== saleDiscountKobo(toKobo(saved.subtotal.toString()), dto.discountAmount) ||
        saved.items.length !== dto.items.length ||
        dto.items.some((line) => !saved.items.some((item) =>
          item.productId === line.productId && item.quantity === line.quantity &&
          money(toKobo(item.unitPrice.toString())) === line.unitPrice))) {
        throw new ConflictException({
          code: 'OFFLINE_DUPLICATE_ID_CONFLICT',
          message: 'This offline transaction ID is already associated with different sale details',
        });
      }
      return saved;
    };

    const previous = verifyExisting(await this.getOfflineExisting(reference));
    if (previous) return this.withReview(previous);

    // Concurrent devices use conditional stock updates in a SERIALIZABLE
    // transaction. A sale that matches the live catalogue is booked as paid.
    // One that does not (price, stock, product, discount or age) is saved as
    // NEEDS_REVIEW: no stock moves and no revenue counts until the owner decides.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const saved = await this.prisma.$transaction(async (tx) => {
          const duplicate = await tx.sale.findUnique({ where: { reference }, include: this.include });
          const repeated = verifyExisting(duplicate);
          if (repeated) return repeated;

          const products = await tx.product.findMany({
            where: { businessId: dto.businessId, id: { in: ids } },
            select: { id: true, name: true, sellingPrice: true, costPrice: true, archivedAt: true },
          });
          if (products.length !== ids.length) {
            throw new ConflictException({
              code: 'OFFLINE_PRODUCT_UNAVAILABLE',
              message: 'A product in this sale does not exist in this business.',
            });
          }
          const reasons: ReviewReason[] = [];
          if (tooOld) {
            reasons.push({
              code: 'OFFLINE_SALE_TOO_OLD',
              message: 'This sale was recorded more than ' + OFFLINE_MAX_AGE_DAYS + ' days before it was uploaded.',
            });
          }
          const productMap = new Map(products.map((p) => [p.id, p]));
          const lines = dto.items.map((item) => {
            const product = productMap.get(item.productId);
            if (!product) throw new ConflictException('Offline product no longer exists');
            const unitKobo = toKobo(item.unitPrice);
            if (unitKobo <= 0n) throw new BadRequestException('Offline price must be positive');
            if (product.archivedAt) {
              reasons.push({
                code: 'OFFLINE_PRODUCT_UNAVAILABLE', productId: item.productId,
                message: product.name + ' was archived before this sale was uploaded.',
              });
            }
            const cataloguePrice = money(toKobo(product.sellingPrice.toString()));
            if (item.unitPrice !== cataloguePrice) {
              reasons.push({
                code: 'OFFLINE_PRICE_CHANGED', productId: item.productId,
                message: product.name + ' was sold offline at NGN ' + item.unitPrice +
                  '; the catalogue price is now NGN ' + cataloguePrice + '.',
              });
            }
            return {
              productId: item.productId, productNameSnapshot: product.name,
              quantity: item.quantity, unitPrice: item.unitPrice, unitCostSnapshot: product.costPrice,
              lineLineKobo: unitKobo * BigInt(item.quantity),
            };
          });
          const sumKobo = lines.reduce((sum, line) => sum + line.lineLineKobo, 0n);
          if (sumKobo <= 0n || sumKobo > 99_999_999_999_999n)
            throw new BadRequestException('Offline sale total outside supported range');

          const discountKobo = saleDiscountKobo(sumKobo, dto.discountAmount);
          try {
            await this.requireDiscountAllowed(tx, userId, dto.businessId, sumKobo, discountKobo);
          } catch (cause: unknown) {
            const body = cause instanceof ForbiddenException ? cause.getResponse() : null;
            const detail = body && typeof body === 'object' ? body as { code?: unknown; message?: unknown } : null;
            if (detail?.code !== 'DISCOUNT_NOT_PERMITTED' && detail?.code !== 'DISCOUNT_ABOVE_LIMIT') throw cause;
            reasons.push({ code: detail.code, message: String(detail.message) });
          }

          const balances = await tx.stockBalance.findMany({
            where: { branchId: dto.branchId, productId: { in: ids } },
            select: { productId: true, quantity: true },
          });
          const onHand = new Map(balances.map((balance) => [balance.productId, balance.quantity]));
          for (const line of lines) {
            const available = onHand.get(line.productId) ?? 0;
            if (available < line.quantity) {
              reasons.push({
                code: 'OFFLINE_STOCK_CONFLICT', productId: line.productId,
                message: line.quantity + ' of ' + line.productNameSnapshot +
                  ' were sold offline, but stock on record is ' + available + '.',
              });
            }
          }

          const total = money(sumKobo - discountKobo);
          const held = reasons.length > 0;
          if (!held) {
            for (const line of [...lines].sort((a, b) => a.productId.localeCompare(b.productId))) {
              const stock = await tx.stockBalance.updateMany({
                where: {
                  productId: line.productId, branchId: dto.branchId,
                  quantity: { gte: line.quantity },
                },
                data: { quantity: { decrement: line.quantity } },
              });
              if (stock.count !== 1) throw new OfflineSyncRetry();
            }
          }

          const sale = await tx.sale.create({
            data: {
              reference, businessId: dto.businessId, branchId: dto.branchId,
              cashierId: userId, customerNameSnapshot: customerName,
              status: held ? 'NEEDS_REVIEW' : 'PAID',
              createdAt: recordedAt, // Preserve the actual sale time on synced receipts.
              subtotal: money(sumKobo), discount: money(discountKobo), total,
              items: { create: lines.map((item) => ({
                productId: item.productId, productNameSnapshot: item.productNameSnapshot,
                quantity: item.quantity, unitPrice: item.unitPrice, unitCostSnapshot: item.unitCostSnapshot, lineTotal: money(item.lineLineKobo),
              })) },
              payments: { create: {
                reference: 'PAY-' + randomUUID(), businessId: dto.businessId,
                channel, status: held ? 'PENDING' : 'SUCCEEDED', amount: total,
                confirmedAt: held ? null : new Date(), provider,
                providerReference: dto.clientRequestId,
                events: { create: held ? {
                  providerEventId: 'offline-held-' + dto.clientRequestId,
                  eventType: HELD_EVENT,
                  payload: { recordedAt: dto.recordedAt, channel, reasons,
                    collectedByUserId: userId, heldAt: new Date().toISOString(),
                    fundsProcessedByKassa: false, syncMode: 'offline-sale-v3' },
                } : {
                  providerEventId: 'offline-' + dto.clientRequestId,
                  eventType: channel === 'CASH' ? 'offline.cash.synced' : 'offline.merchant.attestation.synced',
                  payload: { recordedAt: dto.recordedAt, channel,
                    confirmedByUserId: userId, independentlyVerifiedByKassa: false,
                    fundsProcessedByKassa: false, syncMode: 'offline-sale-v2' },
                } },
              } },
            },
            include: this.include,
          });

          if (!held) {
            await tx.stockMovement.createMany({
              data: lines.map((line) => ({
                productId: line.productId, branchId: dto.branchId,
                delta: -line.quantity, reason: 'SALE' as const, reference,
                note: channel + ' collected offline at ' + dto.recordedAt,
              })),
            });
          }
          return sale;
        }, { isolationLevel: 'Serializable', timeout: 15000, maxWait: 5000 });
        await this.afterStockChange(saved.id);
        return await this.withReview(saved);
      } catch (error: unknown) {
        const code = (error as { code?: string })?.code;
        // Handle races between device retries without issuing a second sale.
        if (code === 'P2002') {
          const existing = verifyExisting(await this.getOfflineExisting(reference));
          if (existing) return this.withReview(existing);
        }
        const retry = code === 'P2034' || error instanceof OfflineSyncRetry;
        if (retry && attempt < 2) continue;
        if (retry) {
          throw new ConflictException({
            code: 'OFFLINE_RETRY_LATER',
            message: 'Inventory was updated concurrently; please retry syncing this sale.',
          });
        }
        throw error;
      }
    }
    throw new ConflictException('Offline sale could not be synchronized');
  }

  /** Adds the reasons a held offline sale is waiting for the owner. */
  private async withReview(sale: Parameters<SalesService['serialize']>[0]) {
    const serialized = this.serialize(sale);
    if (sale.status !== 'NEEDS_REVIEW' || !sale.payments.length) return { ...serialized, review: null };
    const event = await this.prisma.paymentEvent.findFirst({
      where: { paymentId: sale.payments[0].id, eventType: HELD_EVENT },
      select: { payload: true, receivedAt: true },
    });
    const payload = event?.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
      ? event.payload as { reasons?: unknown } : {};
    const reasons = Array.isArray(payload.reasons) ? payload.reasons as ReviewReason[] : [];
    return { ...serialized, review: { heldAt: event?.receivedAt.toISOString() ?? null, reasons } };
  }

  // Offline sales waiting for the owner, oldest first so none is forgotten.
  async reviewQueue(userId: string, query: SalesListQueryDto) {
    await this.checkAccess(userId, query.businessId, query.branchId, 'View transactions');
    const sales = await this.prisma.sale.findMany({
      where: { businessId: query.businessId, branchId: query.branchId, status: 'NEEDS_REVIEW' },
      include: this.include, orderBy: { createdAt: 'asc' }, take: 100,
    });
    return Promise.all(sales.map((sale) => this.withReview(sale)));
  }

  /**
   * The owner's decision on a held offline sale. Approving books it as paid at
   * the price the cashier collected and takes whatever stock is on record
   * (never below zero; any shortfall is written to the audit event). Rejecting
   * cancels it: no stock moves and it never counts as revenue.
   */
  async reviewOffline(userId: string, id: string, dto: ReviewOfflineSaleDto) {
    const sale = await this.prisma.sale.findUnique({ where: { id }, include: this.include });
    if (!sale) throw new NotFoundException('Sale not found');
    // No branch is passed: the owner covers every branch, and a held sale must
    // stay decidable even if its branch has since been deactivated.
    const membership = await requireBusinessPermission(this.prisma, userId, sale.businessId, 'View transactions');
    if (membership.role.name !== 'Owner') {
      throw new ForbiddenException('Only the business owner can decide on a held offline sale');
    }
    const approve = dto.decision === 'APPROVE';
    const payment = sale.payments[0];
    if (sale.status !== 'NEEDS_REVIEW') {
      const decided = payment && await this.prisma.paymentEvent.findUnique({
        where: { paymentId_providerEventId: { paymentId: payment.id, providerEventId: 'offline-review-' + sale.id } },
        select: { eventType: true },
      });
      const same = decided?.eventType === (approve ? 'offline.sale.review.approved' : 'offline.sale.review.rejected');
      if (same) return this.withReview(sale);
      throw new ConflictException('This sale is not waiting for review');
    }
    if (sale.payments.length !== 1 || payment.status !== 'PENDING') {
      throw new ConflictException('This sale is not waiting for review');
    }
    const note = dto.note?.trim() || null;
    try {
      await this.prisma.$transaction(async (tx) => {
        const claim = await tx.sale.updateMany({
          where: { id: sale.id, status: 'NEEDS_REVIEW' },
          data: { status: approve ? 'PAID' : 'CANCELLED' },
        });
        if (claim.count !== 1) throw new ConflictException('This sale was already reviewed');
        const decidedAt = new Date();
        const settled = await tx.payment.updateMany({
          where: { id: payment.id, status: 'PENDING' },
          data: approve ? { status: 'SUCCEEDED', confirmedAt: decidedAt } : { status: 'CANCELLED' },
        });
        if (settled.count !== 1) throw new ConflictException('This sale was already reviewed');
        const stockShortfall: { productId: string; name: string; missing: number }[] = [];
        if (approve) {
          for (const item of [...sale.items].sort((a, b) => a.productId.localeCompare(b.productId))) {
            const balance = await tx.stockBalance.findUnique({
              where: { productId_branchId: { productId: item.productId, branchId: sale.branchId } },
              select: { quantity: true },
            });
            const take = Math.min(item.quantity, Math.max(0, balance?.quantity ?? 0));
            if (take > 0) {
              const moved = await tx.stockBalance.updateMany({
                where: { productId: item.productId, branchId: sale.branchId, quantity: { gte: take } },
                data: { quantity: { decrement: take } },
              });
              if (moved.count !== 1) throw new OfflineSyncRetry();
              await tx.stockMovement.create({
                data: { productId: item.productId, branchId: sale.branchId, delta: -take,
                  reason: 'SALE', reference: sale.reference, note: 'Offline sale approved by owner' },
              });
            }
            if (take < item.quantity) {
              stockShortfall.push({
                productId: item.productId, name: item.productNameSnapshot, missing: item.quantity - take,
              });
            }
          }
        }
        await tx.paymentEvent.create({
          data: {
            paymentId: payment.id, providerEventId: 'offline-review-' + sale.id,
            eventType: approve ? 'offline.sale.review.approved' : 'offline.sale.review.rejected',
            payload: { decidedByUserId: userId, decidedAt: decidedAt.toISOString(), note,
              amount: sale.total.toString(), stockShortfall, fundsProcessedByKassa: false },
          },
        });
      }, { isolationLevel: 'Serializable', timeout: 15000, maxWait: 5000 });
    } catch (error: unknown) {
      if ((error as { code?: string })?.code === 'P2034' || error instanceof OfflineSyncRetry) {
        throw new ConflictException({
          code: 'OFFLINE_RETRY_LATER',
          message: 'Stock changed while this sale was being reviewed. Please try again.',
        });
      }
      throw error;
    }
    await this.afterStockChange(id);
    const updated = await this.prisma.sale.findUnique({ where: { id }, include: this.include });
    return this.withReview(updated!);
  }

  /**
   * After a sale has taken stock (or a refund returned it): tell the owner about
   * any product that has just reached its low-stock level. Never fails the sale.
   */
  private async afterStockChange(saleId: string): Promise<void> {
    try {
      const sale = await this.prisma.sale.findUnique({
        where: { id: saleId },
        select: { businessId: true, branchId: true, items: { select: { productId: true } } },
      });
      if (sale) {
        await checkLowStock(this.prisma, {
          businessId: sale.businessId, branchId: sale.branchId, productIds: sale.items.map(item => item.productId),
        });
      }
    } catch { /* Alerts are best-effort. */ }
  }

  private getOfflineExisting(reference: string) {
    return this.prisma.sale.findUnique({ where: { reference }, include: this.include });
  }
}
