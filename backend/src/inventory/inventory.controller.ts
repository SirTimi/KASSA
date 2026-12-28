import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Patch, Query, Req, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AccessTokenGuard, type AuthenticatedRequest } from '../auth/access-token.guard';
import { InventoryService } from './inventory.service';
import {
  BulkProductsDto,
  CategoryCreateDto, CategoryDeleteDto, CategoryUpdateDto, InventoryScopeQueryDto, ProductCreateDto, RestockDto, AssignProductBarcodeDto,
  InventoryProductsQueryDto, ProductUpdateDto, ProductArchiveDto, StockAdjustmentDto,
} from './dto/inventory.dto';

@ApiTags('Inventory')
@ApiBearerAuth()
@UseGuards(AccessTokenGuard)
@Controller('inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get('categories')
  @ApiOperation({ summary: 'List business categories and branch stock valuation at cost' })
  categories(@Req() req: AuthenticatedRequest, @Query() query: InventoryScopeQueryDto) {
    return this.inventory.listCategories(req.userId, query);
  }

  @Post('categories')
  @ApiOperation({ summary: 'Create a business category (Owner only)' })
  createCategory(@Req() req: AuthenticatedRequest, @Body() dto: CategoryCreateDto) {
    return this.inventory.createCategory(req.userId, dto);
  }

  @Patch('categories/:categoryId')
  @ApiOperation({ summary: 'Rename a category, change its description or make it active or inactive' })
  updateCategory(@Req() req: AuthenticatedRequest,
                 @Param('categoryId', new ParseUUIDPipe()) categoryId: string,
                 @Body() dto: CategoryUpdateDto) {
    return this.inventory.updateCategory(req.userId, categoryId, dto);
  }

  @Delete('categories/:categoryId')
  @ApiOperation({ summary: 'Delete a category that no product uses' })
  deleteCategory(@Req() req: AuthenticatedRequest,
                 @Param('categoryId', new ParseUUIDPipe()) categoryId: string,
                 @Body() dto: CategoryDeleteDto) {
    return this.inventory.deleteCategory(req.userId, categoryId, dto.businessId);
  }

  @Get('alerts')
  @ApiOperation({ summary: 'Products that are low on stock, expired or expiring within 30 days in one branch' })
  alerts(@Req() req: AuthenticatedRequest, @Query() query: InventoryScopeQueryDto) {
    return this.inventory.alerts(req.userId, query);
  }

  @Get('products')
  @ApiOperation({ summary: 'List a business catalogue with stock in one authorised branch' })
  products(@Req() req: AuthenticatedRequest, @Query() query: InventoryProductsQueryDto) {
    return this.inventory.listProducts(req.userId, query);
  }

  @Post('products')
  @ApiOperation({ summary: 'Create a product and opening branch stock movement (Owner only)' })
  createProduct(@Req() req: AuthenticatedRequest, @Body() dto: ProductCreateDto) {
    return this.inventory.createProduct(req.userId, dto);
  }

  @Post('products/bulk')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: 'Add up to 100 products from a spreadsheet, reporting each row (Owner only)' })
  bulkProducts(@Req() req: AuthenticatedRequest, @Body() dto: BulkProductsDto) {
    return this.inventory.bulkCreateProducts(req.userId, dto);
  }

  @Post('products/:productId/image')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 1024 * 1024, files: 1 } }))
  @ApiOperation({ summary: 'Set or replace a product photo (PNG, JPEG or WebP up to 1 MB)' })
  setImage(
    @Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string,
    @Query() query: InventoryScopeQueryDto,
    @UploadedFile() file?: { originalname: string; mimetype: string; size: number; buffer: Buffer },
  ) {
    return this.inventory.setProductImage(req.userId, productId, query, file);
  }

  @Delete('products/:productId/image')
  @ApiOperation({ summary: 'Remove a product photo' })
  removeImage(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string, @Query() query: InventoryScopeQueryDto) {
    return this.inventory.deleteProductImage(req.userId, productId, query);
  }

  @Get('products/:productId/image')
  @ApiOperation({ summary: 'A product photo, for any member of the business' })
  async image(
    @Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string,
    @Query('businessId', ParseUUIDPipe) businessId: string, @Res() res: Response,
  ) {
    const photo = await this.inventory.productImage(req.userId, productId, businessId);
    res.setHeader('Content-Type', photo.mime);
    res.setHeader('Content-Disposition', 'inline');
    // The address carries a version that changes with the photo, so a copy can be kept for a day.
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.end(photo.bytes);
  }

  @Patch('products/:productId')
  @ApiOperation({ summary: 'Edit product catalogue details (Owner only)' })
  updateProduct(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string, @Body() dto: ProductUpdateDto) {
    return this.inventory.updateProduct(req.userId, productId, dto);
  }

  @Patch('products/:productId/archive')
  @ApiOperation({ summary: 'Archive or restore a product without deleting history (Owner only)' })
  archiveProduct(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string, @Body() dto: ProductArchiveDto) {
    return this.inventory.archiveProduct(req.userId, productId, dto);
  }

  @Post('products/:productId/adjust-stock')
  @ApiOperation({ summary: 'Correct branch stock with an audited movement (Owner only)' })
  adjustStock(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string, @Body() dto: StockAdjustmentDto) {
    return this.inventory.adjustStock(req.userId, productId, dto);
  }

  @Patch('products/:productId/barcode')
  @ApiOperation({ summary: 'Assign or replace barcode on an existing business product' })
  barcode(
    @Req() req: AuthenticatedRequest,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: AssignProductBarcodeDto,
  ) {
    return this.inventory.assignBarcode(req.userId, productId, dto);
  }

  @Get('products/:productId/history')
  @ApiOperation({ summary: 'Stock movements and price changes for a product, with who made each one' })
  history(
    @Req() req: AuthenticatedRequest,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @Query() query: InventoryScopeQueryDto,
  ) {
    return this.inventory.history(req.userId, productId, query);
  }

  @Post('products/:productId/restock')
  @ApiOperation({ summary: 'Increase a product stock balance and log an inventory movement (Owner only)' })
  restock(
    @Req() req: AuthenticatedRequest,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @Body() dto: RestockDto,
  ) {
    return this.inventory.restock(req.userId, productId, dto);
  }
}
