import {
  BadGatewayException, BadRequestException, ConflictException,
  ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import {
  SUBSCRIPTION_PLANS, SUBSCRIPTION_ENTITLEMENTS, PAID_PLAN_CODES,
  businessEntitlement, featureGatesEnabled,
} from './subscription-access';

import { monnifyConfig, monnifyToken, initializeMonnify, queryMonnify, trustedMonnifyCheckout, validMonnifyReference, monnifyAmountKobo, type GatewayDomain } from './monnify-gateway';
import { entitlementDomain } from './subscription-access';

@Injectable()
export class SubscriptionService {
  constructor(private readonly prisma: PrismaService) {}

  /** Approved catalog: server is the sole authority for price and term. */
  private plans() {
    return SUBSCRIPTION_PLANS;
  }

  private async owner(userId: string, businessId: string) {
    const membership = await this.prisma.businessMembership.findUnique({
      where: { businessId_userId: { userId, businessId } },
      select: { role: { select: { name: true } } },
    });
    if (membership?.role.name !== 'Owner') {
      throw new ForbiddenException('Only the business owner can manage KASSA subscription billing');
    }
  }

  async status(userId: string, businessId: string) {
    await this.owner(userId, businessId);
    const charges = await this.prisma.subscriptionCharge.findMany({
      where: { businessId }, orderBy: { createdAt: 'desc' }, take: 40,
    });
    const now = new Date();
    const domain = entitlementDomain();
    const current = await this.prisma.subscriptionCharge.findFirst({
      where: { businessId, gatewayDomain: domain, status: 'SUCCEEDED', planCode: { in: PAID_PLAN_CODES },
        periodEnd: { gt: now }, OR: [{ periodStart: null }, { periodStart: { lte: now } }] },
      orderBy: { periodEnd: 'desc' },
    });
    const scheduled = await this.prisma.subscriptionCharge.findFirst({
      where: { businessId, gatewayDomain: domain, status: 'SUCCEEDED', planCode: { in: PAID_PLAN_CODES }, periodStart: { gt: now } },
      orderBy: { periodStart: 'asc' },
    });
    const latest = charges.filter(item => item.status === 'SUCCEEDED' && item.gatewayDomain === domain)
      .sort((a, b) => (b.periodEnd?.getTime() ?? 0) - (a.periodEnd?.getTime() ?? 0))[0];
    let configured = false;
    let environment: GatewayDomain | null = null;
    try { environment = monnifyConfig().domain; configured = this.plans().length > 0; } catch { /* setup incomplete */ }
    const pending = environment ? await this.prisma.subscriptionCharge.findFirst({
      where: { businessId, status: 'PENDING', gatewayProvider: 'MONNIFY', gatewayDomain: environment },
    }) : null;
    const toCharge = (charge: typeof charges[number]) => ({
      id: charge.id, reference: charge.reference, planName: charge.planName,
      amountKobo: charge.amountKobo, durationDays: charge.durationDays,
      status: charge.status, environment: charge.gatewayDomain, provider: charge.gatewayProvider,
      confirmedAt: charge.confirmedAt?.toISOString() ?? null,
      periodEnd: charge.periodEnd?.toISOString() ?? null,
      createdAt: charge.createdAt.toISOString(),
    });
    return {
      configured, environment, provider: 'MONNIFY', entitlementEnvironment: domain, currency: 'NGN',
      plans: this.plans().map(plan => ({
        ...plan,
        testPricing: false,
        entitlement: SUBSCRIPTION_ENTITLEMENTS[plan.tier],
      })),
      entitlement: await businessEntitlement(this.prisma, businessId),
      featureRestrictionsEnabled: featureGatesEnabled(),
      subscription: current ? {
        status: 'ACTIVE' as const, planName: current.planName,
        expiresAt: current.periodEnd?.toISOString() ?? null,
      } : latest ? {
        status: 'EXPIRED' as const, planName: latest.planName,
        expiresAt: latest.periodEnd?.toISOString() ?? null,
      } : { status: 'NOT_ACTIVE' as const, planName: null, expiresAt: null },
      scheduled: scheduled ? { planName: scheduled.planName,
        startsAt: scheduled.periodStart?.toISOString() ?? null } : null,
      pending: pending ? { ...toCharge(pending),
        checkoutUrl: trustedMonnifyCheckout(pending.checkoutUrl, environment!) ? pending.checkoutUrl : null } : null,
      history: charges.map(toCharge),
      automaticRenewal: false,
    };
  }

  async initialize(userId: string, businessId: string, planCode: string) {
    await this.owner(userId, businessId);
    const config = monnifyConfig();
    const { domain } = config;
    const plan = this.plans().find(item => item.code === planCode);
    if (!plan) throw new BadRequestException('Choose a configured subscription plan');
    const pending = await this.prisma.subscriptionCharge.findFirst({
      where: { businessId, status: 'PENDING', gatewayProvider: 'MONNIFY', gatewayDomain: domain },
    });
    if (pending) {
      if (pending.planCode !== plan.code) throw new ConflictException('A different plan is awaiting verification. Resolve that payment first.');
      if (trustedMonnifyCheckout(pending.checkoutUrl, domain)) {
        return { reference: pending.reference, authorizationUrl: pending.checkoutUrl,
          environment: pending.gatewayDomain };
      }
      throw new ConflictException(
        'A billing attempt is pending verification. Do not start another payment; contact KASSA support if it cannot be resolved.',
      );
    }
    const owner = await this.prisma.user.findUnique({
      where: { id: userId }, select: { email: true, fullName: true },
    });
    if (!owner?.email) throw new BadRequestException('Your owner account needs a valid email');
    const frontend = (process.env.FRONTEND_URL ?? '').trim().replace(/\/$/, '');
    if (!/^https:\/\/[A-Za-z0-9.-]+(?::443)?$/.test(frontend)) {
      throw new ServiceUnavailableException('A public HTTPS FRONTEND_URL is required for subscription checkout');
    }
    const token = await monnifyToken(config); // Authenticate before reserving an invoice.
    const ref = 'KSB-' + randomUUID();
    // One pending charge per business, provider and environment.
    try {
      await this.prisma.subscriptionCharge.create({
        data: { businessId, planCode: plan.code, planName: plan.name,
          durationDays: plan.durationDays, amountKobo: plan.amountKobo,
          reference: ref, gatewayDomain: domain, gatewayProvider: 'MONNIFY' },
      });
    } catch (cause) {
      if ((cause as { code?: string })?.code === 'P2002') {
        throw new ConflictException('A billing attempt is already in progress');
      }
      throw cause;
    }

    const result = await initializeMonnify(config, token, {
      amount: plan.amountKobo / 100, currencyCode: 'NGN', paymentReference: ref,
      customerEmail: owner.email, customerName: owner.fullName,
      paymentDescription: 'KASSA subscription: ' + plan.name,
      contractCode: config.contractCode,
      redirectUrl: frontend + '/settings?billing=return',
      paymentMethods: ['CARD', 'ACCOUNT_TRANSFER'],
    });
    if (result.paymentReference !== ref || !validMonnifyReference(result.transactionReference) ||
        !trustedMonnifyCheckout(result.checkoutUrl, domain)) {
      throw new BadGatewayException('Monnify returned an unexpected checkout. Verify the existing invoice before retrying.');
    }
    await this.prisma.subscriptionCharge.update({
      where: { reference: ref }, data: { checkoutUrl: result.checkoutUrl, gatewayReference: result.transactionReference },
    });
    return { reference: ref, authorizationUrl: result.checkoutUrl, environment: domain };
  }

  async verify(userId: string, businessId: string, reference: string) {
    await this.owner(userId, businessId);
    const charge = await this.prisma.subscriptionCharge.findFirst({
      where: { businessId, reference },
    });
    if (!charge) throw new NotFoundException('Billing reference not found in your business');
    return this.verifyReference(reference);
  }

  /** Signed webhooks and owner verification both use server-side verification. */
  async verifyReference(reference: string) {
    if (!/^KSB-[0-9a-f-]{36}$/i.test(reference)) {
      throw new BadRequestException('Invalid KASSA subscription reference');
    }
    const charge = await this.prisma.subscriptionCharge.findUnique({ where: { reference } });
    if (!charge) throw new NotFoundException('Unknown subscription charge');
    if (charge.gatewayProvider !== 'MONNIFY') throw new ConflictException('Historical Paystack charges require separate reconciliation.');
    const config = monnifyConfig();
    if (config.domain !== charge.gatewayDomain) throw new ConflictException('Billing environment mismatch');
    if (charge.status === 'SUCCEEDED') return { reference, status: 'SUCCEEDED', expiresAt: charge.periodEnd?.toISOString() ?? null };
    if (charge.status !== 'PENDING') return { reference, status: charge.status, expiresAt: null };

    const data = await queryMonnify(config, reference);
    // Monnify's documented status responses use currencyCode or currency.
    // Reject contradictory fields rather than accepting an ambiguous payment.
    const currency = data.currencyCode ?? data.currency;
    if (data.paymentReference !== reference || currency !== charge.currency || charge.currency !== 'NGN' ||
        (data.currencyCode !== undefined && data.currency !== undefined && data.currencyCode !== data.currency) ||
        !validMonnifyReference(data.transactionReference) || (charge.gatewayReference && charge.gatewayReference !== data.transactionReference)) {
      throw new ConflictException('Monnify payment details do not match the subscription invoice');
    }
    if (data.paymentStatus !== 'PAID') {
      // Partial/overpayments and reversals require operator reconciliation.
      // Only provider-confirmed, zero-payment expired/failed invoices can be replaced.
      if (['FAILED', 'EXPIRED'].includes(data.paymentStatus ?? '') && monnifyAmountKobo(data.amountPaid) === 0) {
        await this.prisma.subscriptionCharge.updateMany({ where: { reference, status: 'PENDING' }, data: { status: 'FAILED' } });
        return { reference, status: 'FAILED', expiresAt: null };
      }
      return { reference, status: data.paymentStatus ?? 'PENDING', expiresAt: null };
    }
    if (monnifyAmountKobo(data.amountPaid) !== charge.amountKobo) throw new ConflictException('Monnify payment amount does not match the subscription invoice');
    const transactionReference = data.transactionReference;
    // The merchant must bear gateway fees so the invoice principal matches the amount paid.
    // Use verified server time if the provider date format is not an unambiguous ISO timestamp.
    const parsed = typeof data.paidOn === 'string' && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(data.paidOn) ? Date.parse(data.paidOn) : NaN;
    const now = new Date();
    const paidAt = Number.isFinite(parsed) && parsed <= now.getTime() + 300000 && parsed >= charge.createdAt.getTime() - 300000 ? new Date(parsed) : now;
    await this.prisma.$transaction(async tx => {
      const current = await tx.subscriptionCharge.findUnique({ where: { reference } });
      if (!current || current.status !== 'PENDING') return;
      const latest = await tx.subscriptionCharge.findFirst({
        where: { businessId: current.businessId, status: 'SUCCEEDED', gatewayDomain: current.gatewayDomain },
        orderBy: { periodEnd: 'desc' }, select: { periodEnd: true },
      });
      const start = latest?.periodEnd && latest.periodEnd > paidAt ? latest.periodEnd : paidAt;
      const end = new Date(start.getTime() + current.durationDays * 86_400_000);
      await tx.subscriptionCharge.updateMany({
        where: { id: current.id, status: 'PENDING', gatewayProvider: 'MONNIFY', gatewayDomain: config.domain },
        data: { status: 'SUCCEEDED', providerTxnId: 'MONNIFY:' + config.domain + ':' + transactionReference,
          gatewayReference: transactionReference, confirmedAt: paidAt, periodStart: start, periodEnd: end },
      });
    });
    const saved = await this.prisma.subscriptionCharge.findUnique({ where: { reference } });
    return { reference, status: saved?.status ?? 'PENDING', expiresAt: saved?.periodEnd?.toISOString() ?? null };
  }

  async monnifyNotification(reference: string, gatewayReference: string) {
    const config = monnifyConfig();
    const charge = await this.prisma.subscriptionCharge.findUnique({ where: { reference } });
    if (!charge || charge.gatewayProvider !== 'MONNIFY' || charge.gatewayDomain !== config.domain) return { received: true, ignored: true };
    if (charge.gatewayReference && charge.gatewayReference !== gatewayReference) throw new ConflictException('Monnify notification reference mismatch');
    await this.verifyReference(reference);
    return { received: true };
  }
}
