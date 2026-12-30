import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.service';
import { loadCatalogue } from './plan-catalogue';

// The price list as shown on the public website. No sign-in: it holds only
// what any visitor may read, and nothing about any business.
@ApiTags('Public')
@Controller('public')
export class PublicPlansController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('plans')
  @ApiOperation({ summary: 'Current plans, prices, limits and period discounts' })
  async plans() {
    const catalogue = await loadCatalogue(this.prisma);
    const show = (tier: typeof catalogue.free) => ({
      code: tier.code, name: tier.name, monthlyKobo: tier.monthlyKobo,
      maxBranches: tier.maxBranches, maxStaff: tier.maxStaff, ownerIncluded: tier.ownerIncluded, features: tier.features,
    });
    return {
      free: show(catalogue.free),
      tiers: catalogue.tiers.map(show),
      cycles: catalogue.cycles.map(cycle => ({ code: cycle.code, label: cycle.label, months: cycle.months, durationDays: cycle.durationDays, discountPercent: cycle.discountPercent })),
    };
  }
}
