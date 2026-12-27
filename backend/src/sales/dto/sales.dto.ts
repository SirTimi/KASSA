import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, IsISO8601, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';

export class SaleLineDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') productId!: string;
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) @Max(1000000) quantity!: number;
}
export class CreateSaleDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') businessId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') branchId!: string;
  @ApiProperty({ format: 'uuid', description: 'Unique request ID; reuse when retrying the same sale' })
  @IsUUID('4') clientRequestId!: string;
  // USSD and WALLET are not accepted: no confirmation step exists for them,
  // so such a sale could never be completed.
  @ApiProperty({ enum: ['CASH', 'BANK_TRANSFER', 'POS', 'CARD'] })
  @IsIn(['CASH', 'BANK_TRANSFER', 'POS', 'CARD'])
  channel!: 'CASH' | 'BANK_TRANSFER' | 'POS' | 'CARD';
  @ApiPropertyOptional({ format: 'uuid', description: 'Optional existing customer in the same business' })
  @IsOptional() @IsUUID('4') customerId?: string;
  @ApiPropertyOptional({ description: 'Optional customer name printed on the receipt' })
  @IsOptional() @IsString() @MaxLength(120) customerName?: string;

  @ApiPropertyOptional({ example: '500.00', description: 'Sale-wide discount in NGN, less than subtotal' })
  @IsOptional() @IsString() @Matches(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/)
  discountAmount?: string;

  @ApiProperty({ type: [SaleLineDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true })
  @Type(() => SaleLineDto) items!: SaleLineDto[];
}
export class SalesListQueryDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') businessId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') branchId!: string;
}
/** The cashier's own sales, 100 at a time. Page 1 is the newest, as before. */
export class SalesMineQueryDto extends SalesListQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
}
export const SALE_STATUS_FILTERS = ['SUCCESS', 'PENDING', 'FAILED', 'CANCELLED', 'REFUNDED', 'NEEDS_REVIEW'] as const;
export const SALE_CHANNEL_FILTERS = ['CASH', 'BANK_TRANSFER', 'POS', 'CARD', 'USSD', 'WALLET'] as const;

/** Filters shared by the paged transactions list and its export. */
export class SalesFilterQueryDto extends SalesListQueryDto {
  @ApiPropertyOptional({ description: 'Matches the sale reference, customer or cashier name' })
  @IsOptional() @IsString() @MaxLength(80) q?: string;

  @ApiPropertyOptional({ enum: SALE_STATUS_FILTERS })
  @IsOptional() @IsIn(SALE_STATUS_FILTERS) status?: (typeof SALE_STATUS_FILTERS)[number];

  @ApiPropertyOptional({ enum: SALE_CHANNEL_FILTERS })
  @IsOptional() @IsIn(SALE_CHANNEL_FILTERS) channel?: (typeof SALE_CHANNEL_FILTERS)[number];

  @ApiPropertyOptional({ example: '2026-12-01', description: 'First calendar day, Africa/Lagos' })
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;

  @ApiPropertyOptional({ example: '2026-12-31', description: 'Last calendar day (inclusive), Africa/Lagos' })
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;
}

export class SalesPageQueryDto extends SalesFilterQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;

  @ApiPropertyOptional({ minimum: 10, maximum: 100, default: 25 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(10) @Max(100) pageSize?: number;
}

export class SalesExportQueryDto extends SalesFilterQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'The "next" value from the previous batch' })
  @IsOptional() @IsUUID('4') after?: string;
}

export class ConfirmCashDto {
  @ApiProperty({ example: true, description: 'Explicit confirmation of physical cash receipt' })
  @IsIn([true]) cashReceived!: true;
}

/** Cashier attestation, not independent verification by a bank or KASSA. */
export class ConfirmMerchantPaymentDto {
  @ApiProperty({ example: true, description: 'The cashier has checked the merchant bank credit or successful POS terminal record, not a customer screenshot' })
  @IsIn([true]) confirmedReceived!: true;

  @ApiPropertyOptional({ description: 'Optional additional note. No typing is required at normal checkout.' })
  @IsOptional() @IsString() @MaxLength(300)
  verificationNote?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Receiving bank account selected at checkout; merchant-owned only' })
  @IsOptional() @IsUUID('4')
  bankAccountId?: string;

  @ApiPropertyOptional({ example: 'BANK-TRX-12345', description: 'Business bank or POS transaction reference; do not enter PIN, OTP, or card details' })
  @IsOptional() @IsString() @MaxLength(100)
  externalReference?: string;
}

export class CancelSaleDto {
  @ApiPropertyOptional({ description: 'Why the unpaid sale was abandoned' })
  @IsOptional() @IsString() @MaxLength(300)
  reason?: string;
}

/** The owner's decision on an offline sale that did not match the live catalogue. */
export class ReviewOfflineSaleDto {
  @ApiProperty({ enum: ['APPROVE', 'REJECT'], description: 'APPROVE books the sale at the price collected; REJECT cancels it' })
  @IsIn(['APPROVE', 'REJECT'])
  decision!: 'APPROVE' | 'REJECT';

  @ApiPropertyOptional({ description: 'Why the owner approved or rejected it' })
  @IsOptional() @IsString() @MaxLength(300)
  note?: string;
}

/** KASSA records the refund; the business returns the money itself. */
export class RefundSaleDto {
  @ApiProperty({ description: 'Why the sale was refunded' })
  @IsString() @IsNotEmpty() @MaxLength(300)
  reason!: string;

  @ApiProperty({ description: 'True returns the items to branch stock; false for damaged or unreturned goods' })
  @IsBoolean()
  restock!: boolean;
}

export class ScanLookupQueryDto extends SalesListQueryDto {
  @ApiProperty({ description: 'Exact barcode or SKU, as a string to preserve leading zeroes', example: '8901234567890' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  code!: string;
}


/** Cash received on the device, but not yet included in cloud stock/revenue.
 * Only server-confirmed receipts may be marked SYNCED in the client. */
export class OfflineCashLineDto extends SaleLineDto {
  @ApiProperty({ example: "1200.00", description: "Price shown and collected while offline, in NGN" })
  @IsString() @Matches(/^(?:0|[1-9]\d{0,10})\.\d{2}$/)
  unitPrice!: string;
}

export class OfflineCashSaleDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Original device cashier; reject if the authenticated session changed' })
  @IsOptional() @IsUUID('4') expectedUserId?: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') businessId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') branchId!: string;
  @ApiProperty({ format: 'uuid', description: 'Stable UUID generated before saving the sale locally' })
  @IsUUID('4') clientRequestId!: string;
  @ApiProperty({ example: '2026-11-11T17:00:00.000Z' })
  @IsISO8601({ strict: true }) recordedAt!: string;
  @ApiPropertyOptional({ enum: ['CASH', 'BANK_TRANSFER', 'POS', 'CARD'], description: 'Merchant-confirmed method, defaults to CASH for legacy offline records' })
  @IsOptional() @IsIn(['CASH', 'BANK_TRANSFER', 'POS', 'CARD'])
  channel?: 'CASH' | 'BANK_TRANSFER' | 'POS' | 'CARD';
  @ApiPropertyOptional({ description: 'Optional customer name captured during the sale' })
  @IsOptional() @IsString() @MaxLength(120) customerName?: string;
  @ApiPropertyOptional({ enum: [true], description: 'Cash physically received, for cash sales only' })
  @IsOptional() @IsIn([true]) cashReceived?: true;
  @ApiPropertyOptional({ enum: [true], description: 'Cashier checked merchant bank credit / terminal success record, not a customer screenshot' })
  @IsOptional() @IsIn([true]) confirmedReceived?: true;
  @ApiPropertyOptional({ example: '500.00', description: 'Sale-wide discount in NGN, less than subtotal' })
  @IsOptional() @IsString() @Matches(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/)
  discountAmount?: string;

  @ApiProperty({ type: [OfflineCashLineDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true })
  @Type(() => OfflineCashLineDto) items!: OfflineCashLineDto[];
}
