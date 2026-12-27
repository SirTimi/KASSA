import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AccessTokenGuard, type AuthenticatedRequest } from '../auth/access-token.guard';
import { CancelSaleDto, ReviewOfflineSaleDto, ConfirmCashDto, ConfirmMerchantPaymentDto, CreateSaleDto, OfflineCashSaleDto, RefundSaleDto, SalesExportQueryDto, SalesListQueryDto, SalesMineQueryDto, SalesPageQueryDto, ScanLookupQueryDto } from './dto/sales.dto';
import { SalesService } from './sales.service';
import { SaleDisputeDto } from './dto/sale-dispute.dto';

@ApiTags('Sales') @ApiBearerAuth() @UseGuards(AccessTokenGuard) @Controller('sales')
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Post() @ApiOperation({ summary: 'Create pending sale with server-calculated totals' })
  create(@Req() request: AuthenticatedRequest, @Body() dto: CreateSaleDto) {
    return this.sales.create(request.userId, dto);
  }
  @Post('offline-sync')
  @ApiOperation({ summary: 'Synchronize a collected offline cash sale atomically, idempotently and with stock checks' })
  offlineSync(@Req() request: AuthenticatedRequest, @Body() dto: OfflineCashSaleDto) {
    return this.sales.syncOfflineCash(request.userId, dto);
  }

  @Get() @ApiOperation({ summary: 'List latest 100 sales for authorised business branch' })
  list(@Req() request: AuthenticatedRequest, @Query() query: SalesListQueryDto) {
    return this.sales.list(request.userId, query);
  }
  @Get('page')
  @ApiOperation({ summary: 'One page of branch sales with search, filters and totals over every match' })
  page(@Req() request: AuthenticatedRequest, @Query() query: SalesPageQueryDto) {
    return this.sales.page(request.userId, query);
  }
  @Get('export')
  @ApiOperation({ summary: 'Filtered branch sales in batches of 2,000 for a complete download' })
  exportBatch(@Req() request: AuthenticatedRequest, @Query() query: SalesExportQueryDto) {
    return this.sales.exportBatch(request.userId, query);
  }
  @Get('today')
  @ApiOperation({ summary: 'Branch-wide paid sales and amount received today (Africa/Lagos)' })
  today(@Req() request: AuthenticatedRequest, @Query() query: SalesListQueryDto) {
    return this.sales.branchToday(request.userId, query);
  }
  @Get('dashboard')
  @ApiOperation({ summary: 'Cashier sales today, received revenue and recent transactions' })
  dashboard(@Req() request: AuthenticatedRequest, @Query() query: SalesListQueryDto) {
    return this.sales.dashboard(request.userId, query);
  }

  @Get('mine')
  @ApiOperation({ summary: 'List the current cashier’s own sales for their authorised branch, newest first, 100 per page' })
  mine(@Req() request: AuthenticatedRequest, @Query() query: SalesMineQueryDto) {
    return this.sales.mine(request.userId, query);
  }

  @Get('disputes')
  @ApiOperation({ summary: 'Transactions staff reported to KASSA support in the last 90 days' })
  disputes(@Req() request: AuthenticatedRequest, @Query() query: SalesListQueryDto) {
    return this.sales.disputes(request.userId, query);
  }

  @Get('review-queue')
  @ApiOperation({ summary: 'Offline sales held because they did not match the live catalogue, oldest first' })
  reviewQueue(@Req() request: AuthenticatedRequest, @Query() query: SalesListQueryDto) {
    return this.sales.reviewQueue(request.userId, query);
  }

  @Get('receiving-accounts')
  @ApiOperation({ summary: 'Show business-owned receiving accounts to authorised cashiers at checkout' })
  receivingAccounts(@Req() request: AuthenticatedRequest, @Query() query: SalesListQueryDto) {
    return this.sales.merchantReceivingAccounts(request.userId, query);
  }

  @Get('catalog') @ApiOperation({ summary: 'Checkout-safe product catalogue for permitted cashiers' })
  catalog(@Req() request: AuthenticatedRequest, @Query() query: SalesListQueryDto) {
    return this.sales.catalog(request.userId, query);
  }
  @Get('lookup') @ApiOperation({ summary: 'Find a product by barcode or SKU for authorised cashiers' })
  lookup(@Req() request: AuthenticatedRequest, @Query() query: ScanLookupQueryDto) {
    return this.sales.lookupProduct(request.userId, query);
  }

  @Get(':saleId') @ApiOperation({ summary: 'View sale with items and payment status' })
  one(@Req() request: AuthenticatedRequest, @Param('saleId', ParseUUIDPipe) id: string) {
    return this.sales.getOne(request.userId, id);
  }
  @Get(':saleId/dispute')
  dispute(@Req() request: AuthenticatedRequest, @Param('saleId', ParseUUIDPipe) id: string) {
    return this.sales.getDispute(request.userId, id);
  }

  @Post(':saleId/dispute')
  submitDispute(@Req() request: AuthenticatedRequest, @Param('saleId', ParseUUIDPipe) id: string, @Body() dto: SaleDisputeDto) {
    return this.sales.submitDispute(request.userId, id, dto);
  }

  @Get(':saleId/verification-status')
  @ApiOperation({ summary: 'Return actual payment record status; bank/POS auto verification is unavailable until connected' })
  verificationStatus(@Req() request: AuthenticatedRequest, @Param('saleId', ParseUUIDPipe) id: string) {
    return this.sales.merchantVerificationStatus(request.userId, id);
  }

  @Post(':saleId/confirm-merchant-payment')
  @ApiOperation({ summary: 'Record a cashier attestation of direct merchant bank/POS receipt, with audit trail; KASSA does not verify or hold funds' })
  confirmMerchantPayment(
    @Req() request: AuthenticatedRequest,
    @Param('saleId', ParseUUIDPipe) id: string,
    @Body() dto: ConfirmMerchantPaymentDto,
  ) {
    return this.sales.confirmMerchantPayment(request.userId, id, dto);
  }

  @Post(':saleId/cancel')
  @ApiOperation({ summary: 'Cancel a sale that is still awaiting payment; stock is untouched because it was never deducted' })
  cancel(@Req() request: AuthenticatedRequest, @Param('saleId', ParseUUIDPipe) id: string, @Body() dto: CancelSaleDto) {
    return this.sales.cancel(request.userId, id, dto);
  }

  @Post(':saleId/review')
  @ApiOperation({ summary: 'Owner approves a held offline sale at the price collected, or rejects it' })
  review(@Req() request: AuthenticatedRequest, @Param('saleId', ParseUUIDPipe) id: string, @Body() dto: ReviewOfflineSaleDto) {
    return this.sales.reviewOffline(request.userId, id, dto);
  }

  @Post(':saleId/refund')
  @ApiOperation({ summary: 'Record a full refund of a paid sale (owner or Refund sales permission); optionally return items to stock' })
  refund(@Req() request: AuthenticatedRequest, @Param('saleId', ParseUUIDPipe) id: string, @Body() dto: RefundSaleDto) {
    return this.sales.refund(request.userId, id, dto);
  }

  @Post(':saleId/confirm-cash')
  @ApiOperation({ summary: 'Explicitly confirm physical cash received, then decrement inventory atomically' })
  confirmCash(
    @Req() request: AuthenticatedRequest,
    @Param('saleId', ParseUUIDPipe) id: string,
    @Body() dto: ConfirmCashDto,
  ) {
    return this.sales.confirmCash(request.userId, id, dto);
  }
}
