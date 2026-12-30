import {
  BadGatewayException, BadRequestException, ConflictException,
  ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import {
  PAID_PLAN_CODES,
  businessEntitlement, featureGatesEnabled, subscriptionPeriod,
} from './subscription-access';
import { entitlementOf, loadCatalogue } from './plan-catalogue';

import { monnifyConfig, monnifyToken, initializeMonnify, queryMonnify, trustedMonnifyCheckout, validMonnifyReference, monnifyAmountKobo, type GatewayDomain } from './monnify-gateway';
import { entitlementDomain } from './subscription-access';

@Injectable()
export class SubscriptionService {
  constructor(private readonly prisma: PrismaService) {}

  /** The plans on sale now. The server is the sole authority for price and term. */
  private async plans() {
    return (await loadCatalogue(this.prisma)).plans;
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
    const catalogue = await loadCatalogue(this.prisma);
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
    try { environment = monnifyConfig().domain; configured = true; } catch { /* setup incomplete */ }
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
      plans: catalogue.plans.map(plan => ({
        ...plan,
        testPricing: false,
        entitlement: { tier: plan.tier, ...entitlementOf(catalogue.tiers.find(tier => tier.code === plan.tier)!) },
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

  async initialize(userId: string, businessId: string, planCode: string, returnTo: 'web' | 'app' = 'web') {
    await this.owner(userId, businessId);
    const config = monnifyConfig();
    const { domain } = config;
    const catalogue = await loadCatalogue(this.prisma);
    const plan = catalogue.plans.find(item => item.code === planCode);
    if (!plan) throw new BadRequestException('Choose a configured subscription plan');
    const pending = await this.prisma.subscriptionCharge.findFirst({
      where: { businessId, status: 'PENDING', gatewayProvider: 'MONNIFY', gatewayDomain: domain },
    });
    if (pending) {
      const payable = trustedMonnifyCheckout(pending.checkoutUrl, domain);
      if (payable && pending.planCode === plan.code) {
        return { reference: pending.reference, authorizationUrl: pending.checkoutUrl,
          environment: pending.gatewayDomain };
      }
      // The owner wants a different plan, or checkout never started for the
      // old invoice. An unfinished invoice must not lock the business out.
      if (payable) {
        // A link was issued, so money may already be on its way: ask Monnify first.
        const settled = await this.verifyReference(pending.reference);
        if (settled.status === 'SUCCEEDED') {
          throw new ConflictException('Your earlier payment has just been confirmed. Check your subscription before paying again.');
        }
        if (!['PENDING', 'FAILED', 'EXPIRED', 'ABANDONED', 'CANCELLED'].includes(settled.status)) {
          throw new ConflictException('A payment on your earlier invoice needs review. Contact KASSA support before paying again.');
        }
      }
      // Stop offering the old invoice. If it is paid later anyway, verification still honours it.
      await this.prisma.subscriptionCharge.updateMany({
        where: { id: pending.id, status: 'PENDING' }, data: { status: 'SUPERSEDED' },
      });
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
          // What this payment buys is fixed now. Later changes to the plan do not touch it.
          entitlement: entitlementOf(catalogue.tiers.find(tier => tier.code === plan.tier)!),
          reference: ref, gatewayDomain: domain, gatewayProvider: 'MONNIFY' },
      });
    } catch (cause) {
      if ((cause as { code?: string })?.code === 'P2002') {
        throw new ConflictException('A billing attempt is already in progress');
      }
      throw cause;
    }

    let result: Awaited<ReturnType<typeof initializeMonnify>>;
    try {
      result = await initializeMonnify(config, token, {
        amount: plan.amountKobo / 100, currencyCode: 'NGN', paymentReference: ref,
        customerEmail: owner.email, customerName: owner.fullName,
        paymentDescription: 'KASSA subscription: ' + plan.name,
        contractCode: config.contractCode,
        redirectUrl: frontend + (returnTo === 'app' ? '/billing/app-return' : '/settings?billing=return'),
        paymentMethods: ['CARD', 'ACCOUNT_TRANSFER'],
      });
      if (result.paymentReference !== ref || !validMonnifyReference(result.transactionReference) ||
          !trustedMonnifyCheckout(result.checkoutUrl, domain)) {
        throw new BadGatewayException('Monnify returned an unexpected checkout. Try again.');
      }
    } catch (cause) {
      // No checkout link reached the owner, so this invoice cannot be paid
      // through KASSA. Release it instead of leaving the business unable to subscribe.
      await this.prisma.subscriptionCharge.updateMany({
        where: { reference: ref, status: 'PENDING' }, data: { status: 'SUPERSEDED' },
      });
      throw cause;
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
    // A superseded invoice is no longer offered, but if the customer paid it
    // anyway the money must still buy a subscription.
    if (charge.status !== 'PENDING' && charge.status !== 'SUPERSEDED') {
      return { reference, status: charge.status, expiresAt: null };
    }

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
        await this.prisma.subscriptionCharge.updateMany({ where: { reference, status: charge.status }, data: { status: 'FAILED' } });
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
    try {
      await this.prisma.$transaction(async tx => {
        const current = await tx.subscriptionCharge.findUnique({ where: { reference } });
        if (!current || (current.status !== 'PENDING' && current.status !== 'SUPERSEDED')) return;
        // Paid periods that have not ended yet decide whether this is a
        // renewal (queue after them) or an upgrade (start now, with credit).
        const running = await tx.subscriptionCharge.findMany({
          where: { businessId: current.businessId, status: 'SUCCEEDED', gatewayDomain: current.gatewayDomain,
            periodEnd: { gt: paidAt } },
          select: { id: true, planCode: true, amountKobo: true, durationDays: true, periodStart: true, periodEnd: true },
        });
        const period = subscriptionPeriod(current, running, paidAt);
        const claimed = await tx.subscriptionCharge.updateMany({
          where: { id: current.id, status: current.status, gatewayProvider: 'MONNIFY', gatewayDomain: config.domain },
          data: { status: 'SUCCEEDED', providerTxnId: 'MONNIFY:' + config.domain + ':' + transactionReference,
            gatewayReference: transactionReference, confirmedAt: paidAt, periodStart: period.start, periodEnd: period.end },
        });
        if (claimed.count !== 1) return;
        // Their unused value is now part of the new period, so the lower plans end here.
        for (const old of period.replaced) {
          await tx.subscriptionCharge.updateMany({
            where: { id: old.id, status: 'SUCCEEDED' },
            data: { periodEnd: paidAt, ...(old.periodStart && old.periodStart > paidAt ? { periodStart: paidAt } : {}) },
          });
        }
      }, { isolationLevel: 'Serializable' });
    } catch (cause) {
      if ((cause as { code?: string })?.code === 'P2034') {
        throw new ConflictException('Billing was updated at the same time. Verify the payment again.');
      }
      throw cause;
    }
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
