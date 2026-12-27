import {
  BadRequestException, ForbiddenException, Injectable, PayloadTooLargeException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { requireSubscriptionFeature } from '../subscription/subscription-access';
import { ExportBusinessDto } from './dto/export-business.dto';

// Large sections are sent in batches of this size. Each batch carries a "next"
// marker; the client keeps asking until it is null, so a download is always
// complete and no single response grows without limit.
const MAX_ROWS_PER_SECTION = 5000;
const BATCHED_SECTIONS = ['transactions', 'productsInventory', 'customers'];

type CsvCell = string | number | boolean | null;
type Dataset = { key: string; title: string; columns: string[]; rows: CsvCell[][]; next?: string | null };

const iso = (value: Date | null | undefined) => value?.toISOString() ?? '';
const str = (value: unknown) => value == null ? '' : String(value);

@Injectable()
export class BusinessExportService {
  constructor(private readonly prisma: PrismaService) {}

  async export(userId: string, businessId: string, dto: ExportBusinessDto) {
    const membership = await this.prisma.businessMembership.findUnique({
      where: { businessId_userId: { businessId, userId } },
      select: { role: { select: { name: true } } },
    });
    if (membership?.role.name !== 'Owner') {
      throw new ForbiddenException('Only the business owner can export business data');
    }
    await requireSubscriptionFeature(this.prisma, businessId, 'dataExport');

    const now = new Date();
    const dateRange = dto.dateRange ?? 'ALL';
    const from = dateRange === 'LAST_30_DAYS' ? new Date(now.getTime() - 30 * 86400000)
      : dateRange === 'LAST_90_DAYS' ? new Date(now.getTime() - 90 * 86400000)
      : dateRange === 'THIS_YEAR' ? new Date(Date.UTC(now.getUTCFullYear(), 0, 1))
      : null;
    const recent = from ? { createdAt: { gte: from, lte: now } } : {};
    const datasets: Dataset[] = [];
    const ensure = (n: number, section: string) => {
      if (n > MAX_ROWS_PER_SECTION) {
        throw new PayloadTooLargeException(
          section + ' exceeds the 5000-record download limit. Narrow the date range or contact support for a complete archive.',
        );
      }
    };

    const sections = [...new Set(dto.sections)];
    if (dto.after && (sections.length !== 1 || !BATCHED_SECTIONS.includes(sections[0]))) {
      throw new BadRequestException('Continue one large section at a time.');
    }
    const stale = () => new BadRequestException('Export position is no longer valid. Start the export again.');

    for (const key of sections) {
      if (key === 'transactions') {
        if (dto.after && !(await this.prisma.sale.findFirst({ where: { id: dto.after, businessId }, select: { id: true } }))) throw stale();
        const found = await this.prisma.sale.findMany({
          where: { businessId, ...recent },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...(dto.after ? { cursor: { id: dto.after }, skip: 1 } : {}), take: MAX_ROWS_PER_SECTION + 1,
          select: {
            id: true, reference: true, status: true, total: true, subtotal: true, discount: true,
            currency: true, createdAt: true,
            branch: { select: { name: true } },
            cashier: { select: { fullName: true } },
            customer: { select: { fullName: true } },
            payments: { select: {
              reference: true, channel: true, status: true, amount: true,
              provider: true, providerReference: true, confirmedAt: true,
            } },
          },
        });
        const sales = found.slice(0, MAX_ROWS_PER_SECTION);
        datasets.push({
          key, title: 'Transactions',
          next: found.length > MAX_ROWS_PER_SECTION ? sales[sales.length - 1].id : null,
          columns: ['Sale reference', 'Created at (UTC)', 'Branch', 'Customer', 'Cashier',
            'Sale status', 'Subtotal (NGN)', 'Discount (NGN)', 'Total (NGN)', 'Currency',
            'Payment reference', 'Payment channel', 'Payment status', 'Provider',
            'Provider reference', 'Payment amount (NGN)', 'Confirmed at (UTC)', 'Is test'],
          rows: sales.map((sale) => {
            const payment = sale.payments[0];
            return [
              sale.reference, iso(sale.createdAt), sale.branch.name, sale.customer?.fullName ?? '',
              sale.cashier?.fullName ?? '', sale.status, str(sale.subtotal), str(sale.discount),
              str(sale.total), sale.currency, payment?.reference ?? '', payment?.channel ?? '',
              payment?.status ?? '', payment?.provider ?? '', payment?.providerReference ?? '',
              str(payment?.amount), iso(payment?.confirmedAt), payment?.provider === 'PAYSTACK_TEST',
            ];
          }),
        });
      }

      if (key === 'productsInventory') {
        if (dto.after && !(await this.prisma.product.findFirst({ where: { id: dto.after, businessId }, select: { id: true } }))) throw stale();
        const foundProducts = await this.prisma.product.findMany({
          where: { businessId }, orderBy: [{ name: 'asc' }, { id: 'asc' }], ...(dto.after ? { cursor: { id: dto.after }, skip: 1 } : {}), take: MAX_ROWS_PER_SECTION + 1,
          select: {
            id: true, name: true, sku: true, barcode: true, brand: true, unit: true,
            sellingPrice: true, costPrice: true, lowStockThreshold: true,
            category: { select: { name: true } },
            stock: { select: { quantity: true, branch: { select: { name: true } } } },
          },
        });
        const products = foundProducts.slice(0, MAX_ROWS_PER_SECTION);
        const rows = products.flatMap((product) =>
          (product.stock.length ? product.stock : [{ quantity: 0, branch: { name: 'No branch stock' } }])
            .map((entry) => [
              product.sku, product.barcode ?? '', product.name, product.category?.name ?? '',
              product.brand ?? '', product.unit ?? '', str(product.sellingPrice),
              str(product.costPrice), product.lowStockThreshold,
              entry.branch.name, entry.quantity,
            ] as CsvCell[]),
        );
        datasets.push({
          key, title: 'Products & Inventory',
          next: foundProducts.length > MAX_ROWS_PER_SECTION ? products[products.length - 1].id : null,
          columns: ['SKU', 'Barcode', 'Name', 'Category', 'Brand', 'Unit', 'Selling price (NGN)',
            'Cost price (NGN)', 'Low stock threshold', 'Branch', 'Stock quantity'],
          rows,
        });
      }

      if (key === 'customers') {
        if (dto.after && !(await this.prisma.customer.findFirst({ where: { id: dto.after, businessId }, select: { id: true } }))) throw stale();
        const foundCustomers = await this.prisma.customer.findMany({
          where: { businessId, ...recent }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          ...(dto.after ? { cursor: { id: dto.after }, skip: 1 } : {}), take: MAX_ROWS_PER_SECTION + 1,
          select: {
            id: true, fullName: true, email: true, phone: true, address: true,
            notes: true, createdAt: true,
          },
        });
        const customers = foundCustomers.slice(0, MAX_ROWS_PER_SECTION);
        datasets.push({
          key, title: 'Customers',
          next: foundCustomers.length > MAX_ROWS_PER_SECTION ? customers[customers.length - 1].id : null,
          columns: ['Name', 'Email', 'Phone', 'Address', 'Notes', 'Created at (UTC)'],
          rows: customers.map((c) => [
            c.fullName, c.email ?? '', c.phone ?? '', c.address ?? '', c.notes ?? '',
            iso(c.createdAt),
          ]),
        });
      }

      if (key === 'staff') {
        const members = await this.prisma.businessMembership.findMany({
          where: { businessId }, orderBy: { createdAt: 'desc' },
          take: MAX_ROWS_PER_SECTION + 1,
          select: {
            createdAt: true, user: { select: { fullName: true, email: true, phone: true } },
            role: { select: { name: true } },
            branch: { select: { name: true } },
          },
        });
        ensure(members.length, 'Staff');
        datasets.push({
          key, title: 'Staff', columns: ['Name', 'Email', 'Phone', 'Role', 'Assigned branch', 'Joined at (UTC)'],
          rows: members.map((m) => [
            m.user.fullName, m.user.email, m.user.phone ?? '',
            m.role.name, m.branch?.name ?? 'All branches', iso(m.createdAt),
          ]),
        });
      }

      if (key === 'branches') {
        const branches = await this.prisma.branch.findMany({
          where: { businessId }, orderBy: { createdAt: 'asc' },
          take: MAX_ROWS_PER_SECTION + 1,
          select: {
            name: true, code: true, address: true, city: true, state: true,
            phone: true, isActive: true, createdAt: true,
          },
        });
        ensure(branches.length, 'Branches');
        datasets.push({
          key, title: 'Branches', columns: ['Name', 'Code', 'Address', 'City', 'State',
            'Phone', 'Active', 'Created at (UTC)'],
          rows: branches.map((b) => [
            b.name, b.code ?? '', b.address ?? '', b.city ?? '', b.state ?? '',
            b.phone ?? '', b.isActive, iso(b.createdAt),
          ]),
        });
      }

      if (key === 'reportsAnalytics') {
        const [total, paid, pending, test] = await Promise.all([
          this.prisma.sale.count({ where: { businessId, ...recent } }),
          this.prisma.sale.aggregate({
            where: { businessId, ...recent, status: 'PAID',
              payments: { some: { status: 'SUCCEEDED',
                OR: [{ provider: null }, { provider: { not: 'PAYSTACK_TEST' } }] } } },
            _count: { _all: true }, _sum: { total: true },
          }),
          this.prisma.sale.count({ where: { businessId, ...recent, status: 'PENDING_PAYMENT' } }),
          this.prisma.sale.count({
            where: { businessId, ...recent,
              payments: { some: { provider: 'PAYSTACK_TEST' } } },
          }),
        ]);
        datasets.push({
          key, title: 'Reports & Analytics',
          columns: ['Metric', 'Value'],
          rows: [
            ['Generated at (UTC)', now.toISOString()],
            ['Date range', dateRange], ['All transactions', total],
            ['Paid real-money sales', paid._count._all],
            ['Real-money paid sales total (NGN)', str(paid._sum.total ?? '0.00')],
            ['Pending sales', pending], ['Paystack test sales (excluded from revenue)', test],
          ],
        });
      }
    }

    return {
      businessId, generatedAt: now.toISOString(), dateRange,
      includesPersonalData: dto.sections.some((section) => section === 'customers' || section === 'staff'),
      datasets,
    };
  }
}
