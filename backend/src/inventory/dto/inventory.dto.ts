import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

export class InventoryScopeQueryDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  businessId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  branchId!: string;
}

export class CategoryUpdateDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  businessId!: string;

  @ApiPropertyOptional({ example: 'Medicines' })
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ description: 'Inactive categories stay on existing products but cannot be chosen for new ones' })
  @IsOptional() @IsBoolean()
  isActive?: boolean;
}

export class CategoryDeleteDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  businessId!: string;
}

export class CategoryCreateDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  businessId!: string;

  @ApiProperty({ example: 'Medicines' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ProductCreateDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  businessId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  branchId!: string;

  @ApiProperty({ example: 'Vitamin C 1000mg' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name!: string;

  @ApiProperty({ example: 'VIT-001' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  sku!: string;

  @ApiPropertyOptional({ example: '8901234567890', description: 'Barcode / GTIN printed on the product' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  barcode?: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  categoryId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  brand?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  unit?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  // Decimal strings prevent floating-point coercion of currency values.
  @ApiProperty({ example: '6500.00', type: String })
  @IsString()
  @Matches(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/)
  sellingPrice!: string;

  @ApiPropertyOptional({ example: '4000.00', type: String })
  @IsOptional()
  @IsString()
  @Matches(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/)
  costPrice?: string;

  @ApiProperty({ minimum: 0, type: Number })
  @IsInt()
  @Min(0)
  @Max(100000000)
  currentStock!: number;

  @ApiProperty({ minimum: 0, type: Number })
  @IsInt()
  @Min(0)
  @Max(100000000)
  lowStockThreshold!: number;

  @ApiPropertyOptional({ example: '2027-06-30', description: 'Optional expiry date (YYYY-MM-DD). Send an empty string to clear it.' })
  @IsOptional()
  @IsString()
  @Matches(/^(?:[0-9]{4}-[0-9]{2}-[0-9]{2})?$/)
  expiryDate?: string;
}

/**
 * Up to 100 spreadsheet rows at a time. Rows are checked one by one in the
 * service so a mistake in one row is reported for that row instead of
 * rejecting the whole upload.
 */
export class BulkProductsDto extends InventoryScopeQueryDto {
  @ApiProperty({ type: [Object], maxItems: 100 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  rows!: Record<string, unknown>[];
}

export class RestockDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  businessId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  branchId!: string;

  @ApiProperty({ minimum: 1, type: Number })
  @IsInt()
  @Min(1)
  @Max(100000000)
  quantity!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  supplierRef?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class AssignProductBarcodeDto extends InventoryScopeQueryDto {
  @ApiProperty({ example: '8901234567890', description: 'Empty string clears the barcode' })
  @IsString()
  @MaxLength(100)
  barcode!: string;
}

export class InventoryProductsQueryDto extends InventoryScopeQueryDto {
  @ApiPropertyOptional({ enum: ['active', 'archived', 'all'], default: 'active' })
  @IsOptional()
  @IsIn(['active', 'archived', 'all'])
  status?: 'active' | 'archived' | 'all';
}

// Stock is changed only through restock or an audited adjustment.
export class ProductUpdateDto extends OmitType(ProductCreateDto, ['currentStock'] as const) {}

export class ProductArchiveDto extends InventoryScopeQueryDto {
  @ApiProperty()
  @IsBoolean()
  archived!: boolean;
}

export class StockAdjustmentDto extends InventoryScopeQueryDto {
  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  @Max(2147483647)
  expectedStock!: number;

  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  @Max(100000000)
  correctedStock!: number;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}
