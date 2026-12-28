import {
  BadRequestException, ConflictException, ForbiddenException,
  Injectable, NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { requireBusinessPermission } from '../business-access';
import {
  BulkProductsDto,
  CategoryCreateDto, CategoryUpdateDto, InventoryScopeQueryDto, ProductCreateDto, RestockDto, AssignProductBarcodeDto,
  InventoryProductsQueryDto, ProductUpdateDto, ProductArchiveDto, StockAdjustmentDto,
} from './dto/inventory.dto';
import { checkBulkRow } from './bulk-products';
import { MAX_PRODUCT_IMAGE_SIZE, readProductImage, removeProductImage, saveProductImage } from './product-images';
import { checkLowStock, dateOnly, parseExpiryDate } from './low-stock-alerts';

function stockStatus(quantity: number, threshold: number) {
  if (quantity === 0) return 'Out of stock';
  return quantity <= threshold ? 'Low stock' : 'In stock';
}

// Currency values arrive as validated decimal strings; calculate stock cost in integer kobo.
function toKobo(amount: string): bigint {
  const [naira, fraction = ''] = amount.split('.');
  return BigInt(naira) * 100n + BigInt(fraction.padEnd(2, '0'));
}
function fromKobo(amount: bigint): string {
  return `${amount / 100n}.${(amount % 100n).toString().padStart(2, '0')}`;
}

@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService) {}

  private async requireMembership(userId: string, businessId: string, write = false) {
    // Read and write inventory operations use the configured role permission.
    // Non-owners remain restricted to their assigned branch.
    return requireBusinessPermission(
      this.prisma, userId, businessId, 'Manage products & inventory',
    );
  }

  private async requireBranch(userId: string, businessId: string, branchId: string, write = false) {
    const membership = await this.requireMembership(userId, businessId, write);
    if (membership.role.name !== 'Owner' && membership.branchId !== branchId) {
      throw new ForbiddenException('You cannot access another branch');
    }
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, businessId, isActive: true },
      select: { id: true },
    });
    if (!branch) throw new NotFoundException('Active branch not found in this business');
  }

  private async requireOwnerBranch(userId: string, businessId: string, branchId: string) {
    const membership = await requireBusinessPermission(this.prisma, userId, businessId, 'Manage products & inventory', branchId);
    if (membership.role.name !== 'Owner') throw new ForbiddenException('Only the business owner can perform this action');
  }

  async listCategories(userId: string, query: InventoryScopeQueryDto) {
    await this.requireBranch(userId, query.businessId, query.branchId);
    const categories = await this.prisma.category.findMany({
      where: { businessId: query.businessId },
      include: {
        products: {
          select: {
            costPrice: true,
            stock: {
              where: { branchId: query.branchId },
              select: { quantity: true },
            },
          },
        },
      },
      orderBy: { name: 'asc' },
    });
    return categories.map((category) => {
      const stockCostKobo = category.products.reduce((sum, product) => {
        const quantity = product.stock[0]?.quantity ?? 0;
        return sum + (product.costPrice ? toKobo(product.costPrice.toString()) * BigInt(quantity) : 0n);
      }, 0n);
      return {
        id: category.id,
        name: category.name,
        description: category.description,
        products: category.products.length,
        stockValue: fromKobo(stockCostKobo),
        status: category.isActive ? 'Active' : 'Inactive',
      };
    });
  }

  async createCategory(userId: string, dto: CategoryCreateDto) {
    await this.requireMembership(userId, dto.businessId, true);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Enter a category name');
    try {
      return await this.prisma.category.create({
        data: {
          businessId: dto.businessId,
          name,
          description: dto.description?.trim() || null,
          isActive: dto.isActive ?? true,
        },
        select: { id: true, name: true, description: true, isActive: true },
      });
    } catch (error: unknown) {
      if ((error as { code?: string })?.code === 'P2002') {
        throw new ConflictException('A category with this name already exists');
      }
      throw error;
    }
  }

  async updateCategory(userId: string, categoryId: string, dto: CategoryUpdateDto) {
    await this.requireMembership(userId, dto.businessId, true);
    const data: { name?: string; description?: string | null; isActive?: boolean } = {};
    if (dto.name !== undefined) {
      const name = dto.name.trim();
      if (!name) throw new BadRequestException('Enter a category name');
      data.name = name;
    }
    if (dto.description !== undefined) data.description = dto.description.trim() || null;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (!Object.keys(data).length) throw new BadRequestException('No category changes provided');
    try {
      const changed = await this.prisma.category.updateMany({ where: { id: categoryId, businessId: dto.businessId }, data });
      if (changed.count !== 1) throw new NotFoundException('Category not found in this business');
      return this.prisma.category.findUnique({
        where: { id: categoryId }, select: { id: true, name: true, description: true, isActive: true },
      });
    } catch (error: unknown) {
      if ((error as { code?: string })?.code === 'P2002') {
        throw new ConflictException('A category with this name already exists');
      }
      throw error;
    }
  }

  /** A category can only be deleted while no product, active or archived, uses it. */
  async deleteCategory(userId: string, categoryId: string, businessId: string) {
    await this.requireMembership(userId, businessId, true);
    const category = await this.prisma.category.findFirst({
      where: { id: categoryId, businessId }, select: { id: true, _count: { select: { products: true } } },
    });
    if (!category) throw new NotFoundException('Category not found in this business');
    if (category._count.products > 0) {
      throw new ConflictException(
        category._count.products + ' product' + (category._count.products === 1 ? ' uses' : 's use') +
        ' this category. Move them to another category first, or make this one inactive instead.');
    }
    try {
      await this.prisma.category.deleteMany({ where: { id: categoryId, businessId, products: { none: {} } } });
    } catch (error: unknown) {
      if ((error as { code?: string })?.code === 'P2003') throw new ConflictException('A product was just added to this category. Refresh and try again.');
      throw error;
    }
    return { id: categoryId, deleted: true };
  }

  async listProducts(userId: string, query: InventoryProductsQueryDto) {
    await this.requireBranch(userId, query.businessId, query.branchId);
    const products = await this.prisma.product.findMany({
      where: { businessId: query.businessId, ...(query.status === 'all' ? {} : { archivedAt: query.status === 'archived' ? { not: null } : null }) },
      include: {
        category: { select: { name: true } },
        stock: { where: { branchId: query.branchId }, select: { quantity: true } },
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
        brand: product.brand,
        unit: product.unit,
        description: product.description,
        archivedAt: product.archivedAt,
        categoryId: product.categoryId,
        category: product.category?.name ?? 'Uncategorised',
        price: product.sellingPrice.toString(),
        costPrice: product.costPrice?.toString() ?? null,
        stock: quantity,
        lowStockThreshold: product.lowStockThreshold,
        expiryDate: dateOnly(product.expiryDate),
        // Changes whenever the photo does; null when there is none.
        imageVersion: product.imageObject && product.imageUpdatedAt ? String(product.imageUpdatedAt.valueOf()) : null,
        status: stockStatus(quantity, product.lowStockThreshold),
      };
    });
  }

  /** Sets or replaces a product's photo. Same permission as adding a product. */
  async setProductImage(userId: string, productId: string, scope: InventoryScopeQueryDto, file?: { size: number; buffer: Buffer }) {
    await this.requireBranch(userId, scope.businessId, scope.branchId, true);
    const product = await this.prisma.product.findFirst({
      where: { id: productId, businessId: scope.businessId, archivedAt: null }, select: { id: true, imageObject: true },
    });
    if (!product) throw new NotFoundException('Active product not found in this business');
    if (!file?.buffer?.length || file.size > MAX_PRODUCT_IMAGE_SIZE) throw new BadRequestException('Choose a photo of up to 1 MB');
    const objectName = await saveProductImage(scope.businessId, productId, file.buffer);
    const imageUpdatedAt = new Date();
    await this.prisma.product.update({ where: { id: productId }, data: { imageObject: objectName, imageUpdatedAt } });
    if (product.imageObject) await removeProductImage(scope.businessId, productId, product.imageObject);
    return { id: productId, imageVersion: String(imageUpdatedAt.valueOf()) };
  }

  async deleteProductImage(userId: string, productId: string, scope: InventoryScopeQueryDto) {
    await this.requireBranch(userId, scope.businessId, scope.branchId, true);
    const product = await this.prisma.product.findFirst({
      where: { id: productId, businessId: scope.businessId }, select: { id: true, imageObject: true },
    });
    if (!product) throw new NotFoundException('Product not found in this business');
    if (product.imageObject) {
      await this.prisma.product.update({ where: { id: productId }, data: { imageObject: null, imageUpdatedAt: null } });
      await removeProductImage(scope.businessId, productId, product.imageObject);
    }
    return { id: productId, imageVersion: null };
  }

  /** Any member of the business may see product photos: cashiers need them while selling. */
  async productImage(userId: string, productId: string, businessId: string) {
    const member = await this.prisma.businessMembership.findUnique({
      where: { businessId_userId: { businessId, userId } }, select: { id: true },
    });
    if (!member) throw new ForbiddenException('Not a member of this business');
    const product = await this.prisma.product.findFirst({
      where: { id: productId, businessId }, select: { imageObject: true },
    });
    if (!product?.imageObject) throw new NotFoundException('This product has no photo');
    return readProductImage(businessId, productId, product.imageObject);
  }

  /**
   * What needs the owner's attention in one branch: products at or below their
   * low-stock level, and products that have expired or expire within 30 days.
   */
  async alerts(userId: string, query: InventoryScopeQueryDto) {
    await this.requireBranch(userId, query.businessId, query.branchId);
    const soon = new Date(Date.now() + 30 * 86_400_000);
    const products = await this.prisma.product.findMany({
      where: { businessId: query.businessId, archivedAt: null },
      select: { id: true, name: true, sku: true, lowStockThreshold: true, expiryDate: true,
        stock: { where: { branchId: query.branchId }, select: { quantity: true } } },
      orderBy: { name: 'asc' },
    });
    const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z').valueOf();
    const lowStock = products
      .map(product => ({ id: product.id, name: product.name, sku: product.sku,
        stock: product.stock[0]?.quantity ?? 0, lowStockThreshold: product.lowStockThreshold }))
      .filter(product => product.stock <= product.lowStockThreshold)
      .sort((a, b) => a.stock - b.stock);
    const expiring = products
      .filter(product => product.expiryDate && product.expiryDate <= soon)
      .map(product => ({ id: product.id, name: product.name, sku: product.sku,
        expiryDate: dateOnly(product.expiryDate)!, stock: product.stock[0]?.quantity ?? 0,
        daysLeft: Math.round((product.expiryDate!.valueOf() - today) / 86_400_000) }))
      .sort((a, b) => a.daysLeft - b.daysLeft);
    return {
      lowStockCount: lowStock.length, expiringCount: expiring.length,
      lowStock: lowStock.slice(0, 50), expiring: expiring.slice(0, 50),
    };
  }

  async createProduct(userId: string, dto: ProductCreateDto) {
    await this.requireBranch(userId, dto.businessId, dto.branchId, true);
    const category = await this.prisma.category.findFirst({
      where: { id: dto.categoryId, businessId: dto.businessId, isActive: true },
      select: { id: true },
    });
    if (!category) throw new BadRequestException('Choose an active category from this business');
    if (!dto.name.trim() || !dto.sku.trim()) {
      throw new BadRequestException('Product name and SKU are required');
    }
    const expiryDate = parseExpiryDate(dto.expiryDate);
    if (dto.expiryDate !== undefined && expiryDate === undefined) throw new BadRequestException('Enter a real expiry date (YYYY-MM-DD)');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const product = await tx.product.create({
          data: {
            businessId: dto.businessId,
            categoryId: category.id,
            name: dto.name.trim(),
            sku: dto.sku.trim(),
            barcode: dto.barcode?.trim() || null,
            brand: dto.brand?.trim() || null,
            unit: dto.unit?.trim() || null,
            description: dto.description?.trim() || null,
            sellingPrice: dto.sellingPrice,
            costPrice: dto.costPrice ?? null,
            lowStockThreshold: dto.lowStockThreshold,
            expiryDate: expiryDate ?? null,
          },
          select: { id: true, name: true, sku: true },
        });
        await tx.stockBalance.create({
          data: { productId: product.id, branchId: dto.branchId, quantity: dto.currentStock },
        });
        if (dto.currentStock > 0) {
          await tx.stockMovement.create({
            data: {
              productId: product.id,
              branchId: dto.branchId,
              delta: dto.currentStock,
              reason: 'INITIAL_STOCK',
              createdById: userId,
            },
          });
        }
        return { ...product, currentStock: dto.currentStock, message: 'Product saved to the catalogue' };
      });
    } catch (error: unknown) {
      if ((error as { code?: string })?.code === 'P2002') {
        throw new ConflictException('A product with this SKU or barcode already exists in the business');
      }
      throw error;
    }
  }

  /**
   * Adds many products from a spreadsheet. Owner only. Each row is saved on its
   * own: good rows are created, and every other row comes back with the reason
   * it was not, so one mistake does not lose the whole upload. Existing
   * products are never changed; a row whose SKU or barcode is already in use is
   * reported and left alone. Categories named in the file are created if missing.
   */
  async bulkCreateProducts(userId: string, dto: BulkProductsDto) {
    await this.requireOwnerBranch(userId, dto.businessId, dto.branchId);
    const branch = await this.prisma.branch.findFirst({
      where: { id: dto.branchId, businessId: dto.businessId, isActive: true }, select: { id: true },
    });
    if (!branch) throw new NotFoundException('Active branch not found in this business');
    const key = (value: string) => value.trim().toLowerCase();
    const categories = new Map((await this.prisma.category.findMany({
      where: { businessId: dto.businessId }, select: { id: true, name: true, isActive: true },
    })).map(category => [key(category.name), category]));
    const seenSkus = new Set<string>();
    const results: { row: number; sku: string; status: 'created' | 'error'; message?: string }[] = [];
    let createdCategories = 0;

    for (let index = 0; index < dto.rows.length; index++) {
      const checked = checkBulkRow(dto.rows[index]);
      const rawSku = typeof dto.rows[index]?.sku === 'string' ? (dto.rows[index].sku as string).trim().slice(0, 100) : '';
      if ('error' in checked) { results.push({ row: index, sku: rawSku, status: 'error', message: checked.error }); continue; }
      const row = checked.row;
      if (seenSkus.has(key(row.sku))) {
        results.push({ row: index, sku: row.sku, status: 'error', message: 'This SKU appears more than once in the file.' });
        continue;
      }
      seenSkus.add(key(row.sku));
      try {
        let category = categories.get(key(row.category));
        if (category && !category.isActive) {
          results.push({ row: index, sku: row.sku, status: 'error', message: 'Category "' + category.name + '" is inactive. Make it active or use another.' });
          continue;
        }
        if (!category) {
          category = await this.prisma.category.create({
            data: { businessId: dto.businessId, name: row.category }, select: { id: true, name: true, isActive: true },
          });
          categories.set(key(row.category), category);
          createdCategories++;
        }
        const categoryId = category.id;
        await this.prisma.$transaction(async (tx) => {
          const product = await tx.product.create({
            data: {
              businessId: dto.businessId, categoryId, name: row.name, sku: row.sku, barcode: row.barcode,
              brand: row.brand, unit: row.unit, description: row.description,
              sellingPrice: row.sellingPrice, costPrice: row.costPrice,
              lowStockThreshold: row.lowStockThreshold, expiryDate: row.expiryDate,
            },
            select: { id: true },
          });
          await tx.stockBalance.create({
            data: { productId: product.id, branchId: dto.branchId, quantity: row.currentStock,
              // Imported already at or below its level: listed as low, but no email per row.
              lowStockNotifiedAt: row.currentStock <= row.lowStockThreshold ? new Date() : null },
          });
          if (row.currentStock > 0) {
            await tx.stockMovement.create({
              data: { productId: product.id, branchId: dto.branchId, delta: row.currentStock, reason: 'INITIAL_STOCK',
                note: 'Bulk upload', createdById: userId },
            });
          }
        });
        results.push({ row: index, sku: row.sku, status: 'created' });
      } catch (error: unknown) {
        const duplicate = (error as { code?: string })?.code === 'P2002';
        results.push({ row: index, sku: row.sku, status: 'error',
          message: duplicate ? 'A product with this SKU or barcode already exists.' : 'This row could not be saved. Try it again.' });
      }
    }
    return {
      created: results.filter(result => result.status === 'created').length,
      failed: results.filter(result => result.status === 'error').length,
      createdCategories, results,
    };
  }

  async updateProduct(userId: string, productId: string, dto: ProductUpdateDto) {
    await this.requireOwnerBranch(userId, dto.businessId, dto.branchId);
    const product = await this.prisma.product.findFirst({
      where: { id: productId, businessId: dto.businessId, archivedAt: null },
      select: { id: true, sellingPrice: true, costPrice: true },
    });
    if (!product) throw new NotFoundException('Active product not found in this business');
    const category = await this.prisma.category.findFirst({
      where: { id: dto.categoryId, businessId: dto.businessId, isActive: true },
      select: { id: true },
    });
    if (!category) throw new BadRequestException('Choose an active category from this business');
    if (!dto.name.trim() || !dto.sku.trim()) throw new BadRequestException('Product name and SKU are required');
    const expiryDate = parseExpiryDate(dto.expiryDate);
    if (dto.expiryDate !== undefined && expiryDate === undefined) throw new BadRequestException('Enter a real expiry date (YYYY-MM-DD)');
    // Compare as numbers of kobo so "500" and "500.00" are the same price.
    const kobo = (value: { toString(): string } | string | null | undefined) =>
      value === null || value === undefined || value === '' ? null : Math.round(Number(value.toString()) * 100);
    const newCost = dto.costPrice !== undefined ? dto.costPrice : product.costPrice;
    const priceChanged = kobo(product.sellingPrice) !== kobo(dto.sellingPrice) || kobo(product.costPrice) !== kobo(newCost);
    try {
      const result = await this.prisma.$transaction(async (tx) => {
       const updated = await tx.product.updateMany({
        // The old prices are part of the condition, so the recorded "from" value is always the true one.
        where: { id: productId, businessId: dto.businessId, archivedAt: null,
          sellingPrice: product.sellingPrice, costPrice: product.costPrice },
        data: {
          name: dto.name.trim(), sku: dto.sku.trim(), categoryId: category.id,
          sellingPrice: dto.sellingPrice, lowStockThreshold: dto.lowStockThreshold,
          ...(dto.barcode !== undefined ? { barcode: dto.barcode?.trim() || null } : {}),
          ...(dto.brand !== undefined ? { brand: dto.brand?.trim() || null } : {}),
          ...(dto.unit !== undefined ? { unit: dto.unit?.trim() || null } : {}),
          ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
          ...(dto.costPrice !== undefined ? { costPrice: dto.costPrice } : {}),
          ...(expiryDate !== undefined ? { expiryDate } : {}),
        },
       });
       if (updated.count === 1 && priceChanged) {
        await tx.productPriceChange.create({
          data: {
            productId, changedById: userId,
            oldSellingPrice: product.sellingPrice, newSellingPrice: dto.sellingPrice,
            oldCostPrice: product.costPrice, newCostPrice: newCost ?? null,
          },
        });
       }
       return updated;
      });
      if (result.count !== 1) throw new ConflictException('Product changed or was archived. Refresh and try again.');
      // A changed alert level can put the product above or below it without any stock moving.
      await checkLowStock(this.prisma, { businessId: dto.businessId, branchId: dto.branchId, productIds: [productId] });
      return { id: productId, message: 'Product updated' };
    } catch (error: unknown) {
      if ((error as { code?: string })?.code === 'P2002') throw new ConflictException('A product with this SKU or barcode already exists in the business');
      throw error;
    }
  }

  async archiveProduct(userId: string, productId: string, dto: ProductArchiveDto) {
    await this.requireOwnerBranch(userId, dto.businessId, dto.branchId);
    const product = await this.prisma.product.findFirst({
      where: { id: productId, businessId: dto.businessId },
      select: { id: true, archivedAt: true },
    });
    if (!product) throw new NotFoundException('Product not found in this business');
    if (Boolean(product.archivedAt) === dto.archived) return { id: productId, archivedAt: product.archivedAt };
    const archivedAt = dto.archived ? new Date() : null;
    const changed = await this.prisma.product.updateMany({
      where: { id: productId, businessId: dto.businessId, archivedAt: product.archivedAt },
      data: { archivedAt },
    });
    if (changed.count !== 1) throw new ConflictException('Product status changed. Refresh and try again.');
    return { id: productId, archivedAt };
  }

  async adjustStock(userId: string, productId: string, dto: StockAdjustmentDto) {
    await this.requireOwnerBranch(userId, dto.businessId, dto.branchId);
    const reason = dto.reason.trim();
    if (!reason) throw new BadRequestException('Enter a reason for the stock correction');
    if (!Number.isSafeInteger(dto.expectedStock) || dto.expectedStock < 0 || !Number.isSafeInteger(dto.correctedStock) || dto.correctedStock < 0 || dto.correctedStock > 100000000) {
      throw new BadRequestException('Enter a valid whole stock quantity');
    }
    try {
      const corrected = await this.prisma.$transaction(async (tx) => {
        const product = await tx.product.findFirst({
          where: { id: productId, businessId: dto.businessId, archivedAt: null },
          select: { id: true, lowStockThreshold: true },
        });
        if (!product) throw new NotFoundException('Active product not found in this business');
        const key = { productId: product.id, branchId: dto.branchId };
        const balance = await tx.stockBalance.findUnique({ where: { productId_branchId: key }, select: { quantity: true } });
        const previous = balance?.quantity ?? 0;
        if (previous !== dto.expectedStock) throw new ConflictException('Stock changed since you opened this form. Refresh and recount before correcting.');
        const delta = dto.correctedStock - previous;
        if (delta !== 0) {
          if (balance) {
            const changed = await tx.stockBalance.updateMany({ where: { ...key, quantity: previous }, data: { quantity: dto.correctedStock } });
            if (changed.count !== 1) throw new ConflictException('Stock changed. Refresh and recount before correcting.');
          } else {
            await tx.stockBalance.create({ data: { ...key, quantity: dto.correctedStock } });
          }
          await tx.stockMovement.create({ data: { ...key, delta, reason: 'ADJUSTMENT', note: reason, reference: 'USER:' + userId, createdById: userId } });
        }
        return { id: product.id, previousStock: previous, stock: dto.correctedStock, delta, status: stockStatus(dto.correctedStock, product.lowStockThreshold) };
      }, { isolationLevel: 'Serializable' });
      await checkLowStock(this.prisma, { businessId: dto.businessId, branchId: dto.branchId, productIds: [productId] });
      return corrected;
    } catch (error: unknown) {
      const code = (error as { code?: string })?.code;
      if (code === 'P2034' || code === 'P2002') throw new ConflictException('Stock changed concurrently. Refresh and recount before correcting.');
      throw error;
    }
  }

  async assignBarcode(userId: string, productId: string, dto: AssignProductBarcodeDto) {
    await this.requireBranch(userId, dto.businessId, dto.branchId, true);
    const product = await this.prisma.product.findFirst({
      where: { id: productId, businessId: dto.businessId, archivedAt: null },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('Product not found in this business');
    const barcode = dto.barcode.trim();
    try {
      return await this.prisma.product.update({
        where: { id: product.id },
        data: { barcode: barcode || null },
        select: { id: true, name: true, sku: true, barcode: true },
      });
    } catch (cause: unknown) {
      if ((cause as { code?: string })?.code === 'P2002') {
        throw new ConflictException('This barcode is already assigned to a different product');
      }
      throw cause;
    }
  }

  /** Who changed this product's stock and prices, newest first. */
  async history(userId: string, productId: string, query: InventoryScopeQueryDto) {
    await this.requireBranch(userId, query.businessId, query.branchId);
    const product = await this.prisma.product.findFirst({
      where: { id: productId, businessId: query.businessId }, select: { id: true, name: true },
    });
    if (!product) throw new NotFoundException('Product not found in this business');
    const [movements, priceChanges] = await Promise.all([
      this.prisma.stockMovement.findMany({
        where: { productId, branchId: query.branchId },
        orderBy: { createdAt: 'desc' }, take: 100,
        select: { id: true, delta: true, reason: true, reference: true, note: true, createdAt: true,
          createdBy: { select: { fullName: true } } },
      }),
      this.prisma.productPriceChange.findMany({
        where: { productId }, orderBy: { createdAt: 'desc' }, take: 100,
        select: { id: true, oldSellingPrice: true, newSellingPrice: true, oldCostPrice: true,
          newCostPrice: true, createdAt: true, changedBy: { select: { fullName: true } } },
      }),
    ]);
    return {
      product,
      movements: movements.map(({ createdBy, reference, ...row }) => ({
        ...row,
        // Older corrections stored the user id in the reference; never expose that as text.
        reference: reference?.startsWith('USER:') ? null : reference,
        by: createdBy?.fullName ?? null,
      })),
      priceChanges: priceChanges.map(({ changedBy, ...row }) => ({
        id: row.id, createdAt: row.createdAt,
        oldSellingPrice: row.oldSellingPrice.toString(), newSellingPrice: row.newSellingPrice.toString(),
        oldCostPrice: row.oldCostPrice?.toString() ?? null, newCostPrice: row.newCostPrice?.toString() ?? null,
        by: changedBy?.fullName ?? null,
      })),
    };
  }

  async restock(userId: string, productId: string, dto: RestockDto) {
    await this.requireBranch(userId, dto.businessId, dto.branchId, true);
    const product = await this.prisma.product.findFirst({
      where: { id: productId, businessId: dto.businessId, archivedAt: null },
      select: { id: true, name: true, lowStockThreshold: true },
    });
    if (!product) throw new NotFoundException('Product not found in this business');

    const restocked = await this.prisma.$transaction(async (tx) => {
      const balance = await tx.stockBalance.upsert({
        where: { productId_branchId: { productId: product.id, branchId: dto.branchId } },
        create: { productId: product.id, branchId: dto.branchId, quantity: dto.quantity },
        update: { quantity: { increment: dto.quantity } },
        select: { quantity: true },
      });
      await tx.stockMovement.create({
        data: {
          productId: product.id,
          branchId: dto.branchId,
          delta: dto.quantity,
          reason: 'RESTOCK',
          reference: dto.supplierRef?.trim() || null,
          note: dto.note?.trim() || null,
          createdById: userId,
        },
      });
      return {
        id: product.id,
        name: product.name,
        added: dto.quantity,
        stock: balance.quantity,
        status: stockStatus(balance.quantity, product.lowStockThreshold),
      };
    });
    // Back above its level: the next drop alerts again.
    await checkLowStock(this.prisma, { businessId: dto.businessId, branchId: dto.branchId, productIds: [productId] });
    return restocked;
  }
}
