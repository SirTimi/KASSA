import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { requireBusinessPermission } from '../business-access';
import { DEFAULT_STAFF_ROLES } from '../staff-branches/default-staff-roles';
import { PAID_PLAN_CODES, entitlementDomain, featureGatesEnabled } from '../subscription/subscription-access';
import { loadCatalogue } from '../subscription/plan-catalogue';
import { cleanReferralCode, newReferralCode } from './referrals';
import { OnboardingDto } from './dto/onboarding.dto';
import { UpdateBusinessSettingsDto } from './dto/update-business-settings.dto';
import { CreateMerchantBankAccountDto, UpdateMerchantBankAccountDto } from './dto/merchant-bank-account.dto';

@Injectable()
export class BusinessesService {
  constructor(private readonly prisma: PrismaService) {}

  private async requireOwner(userId: string, businessId: string): Promise<void> {
    const membership = await this.prisma.businessMembership.findUnique({
      where: { businessId_userId: { businessId, userId } },
      select: { role: { select: { name: true } } },
    });
    if (!membership || membership.role.name !== 'Owner') {
      throw new ForbiddenException('Only business owners can edit business settings');
    }
  }

  async settings(userId: string, businessId: string, branchId?: string) {
    await requireBusinessPermission(this.prisma, userId, businessId, 'Manage business settings');
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: {
        id: true, name: true, type: true, payoutSchedule: true,
        settlementBankName: true, settlementAccountLast4: true, maxDiscountPercent: true, lowStockEmails: true,
      },
    });
    if (!business) throw new NotFoundException('Business not found');

    const branch = await this.prisma.branch.findFirst({
      where: { businessId, ...(branchId ? { id: branchId } : {}) },
      select: { id: true, name: true, address: true, phone: true },
      orderBy: { createdAt: 'asc' },
    });
    if (branchId && !branch) throw new NotFoundException('Branch not found in this business');

    return {
      businessId: business.id,
      businessName: business.name,
      businessType: business.type ?? '',
      payoutSchedule: business.payoutSchedule,
      settlementBankName: business.settlementBankName,
      settlementAccountLast4: business.settlementAccountLast4,
      // Bank details are preferences only; no payout verification is integrated.
      payoutVerified: false,
      maxDiscountPercent: business.maxDiscountPercent,
      lowStockEmails: business.lowStockEmails,
      branchId: branch?.id ?? null,
      branchName: branch?.name ?? '',
      branchAddress: branch?.address ?? '',
      branchPhone: branch?.phone ?? '',
    };
  }

  async updateSettings(userId: string, businessId: string, dto: UpdateBusinessSettingsDto) {
    await requireBusinessPermission(this.prisma, userId, businessId, 'Manage business settings');
    const includesBusiness = dto.businessName !== undefined ||
      dto.businessType !== undefined || dto.payoutSchedule !== undefined ||
      dto.maxDiscountPercent !== undefined || dto.lowStockEmails !== undefined;
    // The discount limit is a control on staff, so only the owner may change it.
    // Low-stock emails go to the owner, so the owner decides whether to get them.
    if (dto.maxDiscountPercent !== undefined || dto.lowStockEmails !== undefined) await this.requireOwner(userId, businessId);
    const includesBranch = dto.branchAddress !== undefined || dto.branchPhone !== undefined;
    if (!includesBusiness && !includesBranch) {
      throw new BadRequestException('No supported settings were provided');
    }
    if (dto.businessName !== undefined && !dto.businessName.trim()) {
      throw new BadRequestException('Business name cannot be blank');
    }
    if (includesBranch && !dto.branchId) {
      throw new BadRequestException('A branch must be selected to update its contact details');
    }
    if (dto.branchId) {
      const branch = await this.prisma.branch.findFirst({
        where: { id: dto.branchId, businessId }, select: { id: true },
      });
      if (!branch) throw new NotFoundException('Branch not found in this business');
    }

    await this.prisma.$transaction(async (tx) => {
      if (includesBusiness) {
        await tx.business.update({
          where: { id: businessId },
          data: {
            ...(dto.businessName !== undefined ? { name: dto.businessName.trim() } : {}),
            ...(dto.businessType !== undefined ? { type: dto.businessType.trim() || null } : {}),
            ...(dto.maxDiscountPercent !== undefined ? { maxDiscountPercent: dto.maxDiscountPercent } : {}),
            ...(dto.lowStockEmails !== undefined ? { lowStockEmails: dto.lowStockEmails } : {}),
          },
        });
      }
      if (includesBranch && dto.branchId) {
        await tx.branch.update({
          where: { id: dto.branchId },
          data: {
            ...(dto.branchAddress !== undefined ? { address: dto.branchAddress.trim() || null } : {}),
            ...(dto.branchPhone !== undefined ? { phone: dto.branchPhone.trim() || null } : {}),
          },
        });
      }
    });
    return this.settings(userId, businessId, dto.branchId);
  }

  // Only business owners may register or manage receiving instructions.
  // Bank ownership and account-name verification are NOT implied.
  async listMerchantAccounts(userId: string, businessId: string) {
    await this.requireOwner(userId, businessId);
    return this.prisma.merchantBankAccount.findMany({
      where: { businessId }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
  }

  async createMerchantAccount(userId: string, businessId: string, dto: CreateMerchantBankAccountDto) {
    await this.requireOwner(userId, businessId);
    const bankName = dto.bankName.trim();
    const accountName = dto.accountName.trim();
    if (!bankName || !accountName || !/^\d{10}$/.test(dto.accountNumber)) {
      throw new BadRequestException('Enter a bank name, a 10-digit receiving account and an account name');
    }
    return this.prisma.$transaction(async tx => {
      const count = await tx.merchantBankAccount.count({ where: { businessId } });
      if (count >= 10) throw new BadRequestException('Maximum of ten receiving accounts per business');
      const makeDefault = dto.isDefault === true || count === 0;
      if (makeDefault) await tx.merchantBankAccount.updateMany({ where: { businessId, isDefault: true }, data: { isDefault: false } });
      return tx.merchantBankAccount.create({
        data: { businessId, bankName, accountNumber: dto.accountNumber,
          accountName, isDefault: makeDefault },
      });
    });
  }

  async updateMerchantAccount(userId: string, businessId: string, accountId: string, dto: UpdateMerchantBankAccountDto) {
    await this.requireOwner(userId, businessId);
    const account = await this.prisma.merchantBankAccount.findFirst({ where: { id: accountId, businessId } });
    if (!account) throw new NotFoundException('Receiving account not found');
    if (dto.isDefault === false && account.isDefault) {
      throw new BadRequestException('Choose a different default account instead');
    }
    if (dto.bankName !== undefined && !dto.bankName.trim() ||
        dto.accountName !== undefined && !dto.accountName.trim()) {
      throw new BadRequestException('Bank and account names cannot be blank');
    }
    if (dto.bankName === undefined && dto.accountName === undefined &&
        dto.accountNumber === undefined && dto.isDefault === undefined) {
      throw new BadRequestException('No account changes provided');
    }
    return this.prisma.$transaction(async tx => {
      if (dto.isDefault === true) await tx.merchantBankAccount.updateMany({
        where: { businessId, isDefault: true }, data: { isDefault: false },
      });
      return tx.merchantBankAccount.update({
        where: { id: accountId },
        data: {
          ...(dto.bankName !== undefined ? { bankName: dto.bankName.trim() } : {}),
          ...(dto.accountName !== undefined ? { accountName: dto.accountName.trim() } : {}),
          ...(dto.accountNumber !== undefined ? { accountNumber: dto.accountNumber } : {}),
          ...(dto.isDefault === true ? { isDefault: true } : {}),
        },
      });
    });
  }

  async deleteMerchantAccount(userId: string, businessId: string, accountId: string) {
    await this.requireOwner(userId, businessId);
    return this.prisma.$transaction(async tx => {
      const account = await tx.merchantBankAccount.findFirst({ where: { id: accountId, businessId } });
      if (!account) throw new NotFoundException('Receiving account not found');
      await tx.merchantBankAccount.delete({ where: { id: accountId } });
      if (account.isDefault) {
        const next = await tx.merchantBankAccount.findFirst({ where: { businessId }, orderBy: { createdAt: 'asc' } });
        if (next) await tx.merchantBankAccount.update({ where: { id: next.id }, data: { isDefault: true } });
      }
      return { deleted: true };
    });
  }

  /**
   * The business behind a referral code, or null. A wrong or mistyped code is
   * ignored rather than refused: it must never stop someone setting up.
   * People cannot refer a business of their own.
   */
  private async referrerFor(userId: string, raw: unknown): Promise<string | null> {
    const code = cleanReferralCode(raw);
    if (!code) return null;
    const referrer = await this.prisma.business.findUnique({
      where: { referralCode: code },
      select: { id: true, memberships: { where: { userId }, select: { id: true }, take: 1 } },
    });
    if (!referrer || referrer.memberships.length) return null;
    return referrer.id;
  }

  /** The owner's referral code and the businesses that signed up with it. */
  async referrals(userId: string, businessId: string) {
    await this.requireOwner(userId, businessId);
    let code = (await this.prisma.business.findUnique({ where: { id: businessId }, select: { referralCode: true } }))?.referralCode ?? null;
    // The code is made the first time the owner opens this page.
    for (let attempt = 0; !code && attempt < 5; attempt++) {
      const candidate = newReferralCode();
      try {
        const claimed = await this.prisma.business.updateMany({
          where: { id: businessId, referralCode: null }, data: { referralCode: candidate },
        });
        code = claimed.count ? candidate
          : (await this.prisma.business.findUnique({ where: { id: businessId }, select: { referralCode: true } }))?.referralCode ?? null;
      } catch (cause) {
        if ((cause as { code?: string })?.code !== 'P2002') throw cause; // another business has this code: try a new one
      }
    }
    if (!code) throw new ConflictException('Your referral code could not be created. Try again.');

    // "Subscribed" means a confirmed, real payment for a paid plan.
    const paid = { status: 'SUCCEEDED' as const, gatewayDomain: entitlementDomain(), planCode: { in: PAID_PLAN_CODES } };
    const [signedUp, subscribed, recent] = await Promise.all([
      this.prisma.business.count({ where: { referredByBusinessId: businessId } }),
      this.prisma.business.count({ where: { referredByBusinessId: businessId, subscriptionCharges: { some: paid } } }),
      this.prisma.business.findMany({
        where: { referredByBusinessId: businessId },
        orderBy: [{ referredAt: 'desc' }, { createdAt: 'desc' }], take: 100,
        select: { name: true, referredAt: true, createdAt: true,
          subscriptionCharges: { where: paid, orderBy: { confirmedAt: 'asc' }, take: 1, select: { confirmedAt: true } } },
      }),
    ]);
    return {
      code, signedUp, subscribed,
      referrals: recent.map(item => ({
        businessName: item.name,
        joinedAt: (item.referredAt ?? item.createdAt).toISOString(),
        subscribed: item.subscriptionCharges.length > 0,
        firstPaidAt: item.subscriptionCharges[0]?.confirmedAt?.toISOString() ?? null,
      })),
    };
  }

  async onboard(userId: string, dto: OnboardingDto) {
    // New businesses start on the no-subscription tier; they can add branches
    // after upgrading. Existing business branches are never removed.
    if (featureGatesEnabled() && dto.branches.length > (await loadCatalogue(this.prisma)).free.maxBranches) {
      throw new BadRequestException('Start with one branch, then upgrade your KASSA subscription to add more.');
    }
    const branchNames = dto.branches.map((branch) => branch.name.trim().toLowerCase());
    if (new Set(branchNames).size !== branchNames.length) {
      throw new BadRequestException('Branch names must be unique within a business');
    }
    if (dto.accountNumber && !dto.settlementBank?.trim()) {
      throw new BadRequestException('Select a bank if an account number is supplied');
    }

    // KASSA makes no payouts: customers pay the business directly. A payout
    // schedule sent by an older app is accepted and ignored.

    // A retry after a timeout carries the same key. Return the business that
    // the first attempt created rather than making a duplicate.
    const repeated = dto.clientRequestId ? await this.onboardedBefore(userId, dto.clientRequestId) : null;
    if (repeated) return repeated;
    const referredBy = await this.referrerFor(userId, dto.referralCode);

    try {
     return await this.prisma.$transaction(async (tx) => {
      const business = await tx.business.create({
        data: {
          onboardingRequestId: dto.clientRequestId ?? null,
          referredByBusinessId: referredBy,
          referredAt: referredBy ? new Date() : null,
          name: dto.businessName.trim(),
          type: dto.businessType?.trim() || null,
          legalName: dto.registeredName?.trim() || null,
          staffCountEstimate: dto.staffCount ?? null,
          settlementBankName: dto.settlementBank?.trim() || null,
          // NEVER store unverified complete bank account numbers.
          settlementAccountLast4: dto.accountNumber?.slice(-4) || null,
        },
      });

      if (dto.accountNumber && dto.settlementBank?.trim()) {
        await tx.merchantBankAccount.create({
          data: {
            businessId: business.id,
            bankName: dto.settlementBank.trim(),
            accountNumber: dto.accountNumber,
            accountName: dto.accountName?.trim() || dto.businessName.trim(),
            isDefault: true,
          },
        });
      }

      const ownerRole = await tx.businessRole.create({
        data: {
          businessId: business.id,
          name: 'Owner',
          description: 'Business owner with full merchant access',
          permissions: ['*'],
          isSystem: true,
        },
      });

      await tx.businessRole.createMany({
        data: DEFAULT_STAFF_ROLES.map(role => ({ ...role, businessId: business.id, isSystem: false })),
      });

      await tx.businessMembership.create({
        data: { businessId: business.id, userId, roleId: ownerRole.id },
      });

      await tx.branch.createMany({
        data: dto.branches.map((branch) => ({
          businessId: business.id,
          name: branch.name.trim(),
          address: branch.address?.trim() || null,
          phone: branch.phone?.trim() || null,
        })),
      });

      if (dto.staff?.length) {
        await tx.staffOnboardingDraft.createMany({
          data: dto.staff.map((member) => ({
            businessId: business.id,
            fullName: member.fullName.trim(),
            roleName: member.role.trim(),
            phone: member.phone?.trim() || null,
          })),
        });
      }

      const branches = await tx.branch.findMany({
        where: { businessId: business.id },
        select: { id: true, name: true, address: true, phone: true },
        orderBy: { name: 'asc' },
      });
      return {
        id: business.id,
        name: business.name,
        type: business.type,
        payoutSchedule: business.payoutSchedule,
        receivingAccountStatus: dto.accountNumber ? 'OWNER_SUPPLIED_UNVERIFIED' : 'NOT_CONFIGURED',
        branches,
        savedStaffDrafts: dto.staff?.length ?? 0,
        message: 'Business onboarded. Customer payments go directly to the business; no KASSA payouts occur.',
      };
     });
    } catch (error: unknown) {
      // Two copies of the same request raced; the other one created the business.
      if (dto.clientRequestId && (error as { code?: string })?.code === 'P2002') {
        const existing = await this.onboardedBefore(userId, dto.clientRequestId);
        if (existing) return existing;
      }
      throw error;
    }
  }

  private async onboardedBefore(userId: string, clientRequestId: string) {
    const business = await this.prisma.business.findUnique({
      where: { onboardingRequestId: clientRequestId },
      select: {
        id: true, name: true, type: true, payoutSchedule: true,
        branches: { select: { id: true, name: true, address: true, phone: true }, orderBy: { name: 'asc' } },
        memberships: { where: { userId, role: { name: 'Owner' } }, select: { id: true } },
        _count: { select: { merchantBankAccounts: true, staffDrafts: true } },
      },
    });
    if (!business) return null;
    // The key only ever returns a business to the person who created it.
    if (!business.memberships.length) throw new ConflictException('This setup request was already used. Start again.');
    return {
      id: business.id, name: business.name, type: business.type, payoutSchedule: business.payoutSchedule,
      receivingAccountStatus: business._count.merchantBankAccounts ? 'OWNER_SUPPLIED_UNVERIFIED' : 'NOT_CONFIGURED',
      branches: business.branches,
      savedStaffDrafts: business._count.staffDrafts,
      message: 'Business onboarded. Customer payments go directly to the business; no KASSA payouts occur.',
    };
  }

  async myBusinesses(userId: string) {
    const memberships = await this.prisma.businessMembership.findMany({
      where: { userId },
      select: {
        branchId: true,
        role: { select: { name: true, permissions: true } },
        business: {
          select: {
            id: true, name: true, type: true, createdAt: true, maxDiscountPercent: true,
            branches: { select: { id: true, name: true, address: true, isActive: true } },
          },
        },
      },
    });
    return memberships.map((membership) => ({
      ...membership.business,
      branches: membership.role.name === 'Owner'
        ? membership.business.branches
        : membership.business.branches.filter((branch) => branch.id === membership.branchId),
      myRole: membership.role.name,
      // Expose only the current user's own role permissions so the UI can
      // hide unavailable navigation; API authorization remains authoritative.
      myPermissions: Array.isArray(membership.role.permissions)
        ? membership.role.permissions.filter((permission): permission is string => typeof permission === 'string')
        : [],
    }));
  }
}
