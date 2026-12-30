const test = require('node:test');
const assert = require('node:assert/strict');
const {
  businessEntitlement, entitlementFor, tierForPlan, tierRank,
  requireSubscriptionFeature, requireSubscriptionCapacity, capacityTransaction,
} = require('../src/subscription/subscription-access');
const {
  DEFAULT_TIERS, DEFAULT_DISCOUNTS, buildCatalogue, entitlementOf, forgetCatalogue, loadCatalogue, readEntitlement,
} = require('../src/subscription/plan-catalogue');

const launch = buildCatalogue(DEFAULT_TIERS, DEFAULT_DISCOUNTS);
const tierRow = tier => ({ code: tier.code, name: tier.name, monthlyKobo: tier.monthlyKobo, maxBranches: tier.maxBranches,
  maxStaff: tier.maxStaff, ownerIncluded: tier.ownerIncluded, ...tier.features });
/** A database double holding the given plan values. */
const planStore = (tiers, discounts, charge = null) => ({
  subscriptionPlanTier: { findMany: async () => tiers.map(tierRow) },
  billingSetting: { findUnique: async () => discounts },
  subscriptionCharge: { findFirst: async () => charge },
});

test('the launch catalogue has twelve unique plans with exact prices in kobo and durations', () => {
  assert.equal(new Set(launch.plans.map(p => p.code)).size, 12);
  const prices = {
    starter: [200000, 540000, 1920000],
    growth: [500000, 1350000, 4800000],
    business: [1000000, 2700000, 9600000],
    enterprise: [1800000, 4860000, 17280000],
  };
  for (const [tier, amounts] of Object.entries(prices)) {
    const plans = launch.plans.filter(p => p.tier === tier);
    assert.deepEqual(plans.map(p => p.amountKobo), amounts);
    assert.deepEqual(plans.map(p => p.durationDays), [30, 90, 365]);
    assert.deepEqual(plans.map(p => p.discountPercent), [0, 10, 20]);
    for (const p of plans) assert.equal(tierForPlan(p.code), tier);
  }
  assert.deepEqual(['starter_monthly', 'growth_annual', 'enterprise_quarterly', 'annual', 'nonsense'].map(tierRank), [1, 2, 4, 0, 0]);
});

test('paid capacity and all core premium features depend on tier, not billing cycle', async () => {
  const limits = { starter: [1, 3], growth: [2, 10], business: [5, 25], enterprise: [10, 50] };
  const bare = { subscriptionCharge: { findFirst: async () => null } };
  for (const [tier, expected] of Object.entries(limits)) {
    const e = await entitlementFor(bare, tier);
    assert.deepEqual([e.maxBranches, e.maxStaff], expected);
    assert.equal(e.ownerIncluded, false);
    assert.equal(Object.values(e.features).every(Boolean), true);
  }
  assert.equal((await entitlementFor(bare, 'free')).maxStaff, 1);
  assert.equal((await entitlementFor(bare, 'monthly')).ownerIncluded, true);
  assert.equal((await entitlementFor(bare, 'quarterly')).features.grossProfit, false);
  assert.equal((await entitlementFor(bare, 'annual')).maxStaff, 50);
});

test('prices and discounts set by an admin produce the plans on sale', async () => {
  forgetCatalogue();
  const tiers = DEFAULT_TIERS.map(tier => tier.code === 'starter' ? { ...tier, monthlyKobo: 250000, maxStaff: 5 } : tier);
  const catalogue = await loadCatalogue(planStore(tiers, { quarterlyDiscountPercent: 5, annualDiscountPercent: 25 }));
  const starter = catalogue.plans.filter(plan => plan.tier === 'starter');
  assert.deepEqual(starter.map(plan => plan.amountKobo), [250000, 712500, 2250000]);      // 2,500 / 7,125 / 22,500 naira
  assert.deepEqual(starter.map(plan => plan.discountPercent), [0, 5, 25]);
  assert.deepEqual(starter.map(plan => plan.savingsKobo), [0, 37500, 750000]);
  assert.equal(catalogue.tiers.find(tier => tier.code === 'starter').maxStaff, 5);
  // Untouched tiers keep their price; only the discount moved.
  assert.deepEqual(catalogue.plans.filter(plan => plan.tier === 'growth').map(plan => plan.amountKobo), [500000, 1425000, 4500000]);
  forgetCatalogue();
});

test('a business keeps what it paid for when the plan is changed afterwards', async () => {
  forgetCatalogue();
  const bought = entitlementOf(DEFAULT_TIERS.find(tier => tier.code === 'growth'));       // 2 branches, 10 staff, all features
  // Since the purchase an admin cut Growth to 1 branch and 4 staff and removed data export.
  const cut = DEFAULT_TIERS.map(tier => tier.code === 'growth'
    ? { ...tier, maxBranches: 1, maxStaff: 4, features: { ...tier.features, dataExport: false } } : tier);
  const paid = { planCode: 'growth_quarterly', periodEnd: new Date(Date.now() + 86400000), entitlement: bought };
  const mine = await businessEntitlement(planStore(cut, DEFAULT_DISCOUNTS, paid), 'business');
  assert.deepEqual([mine.tier, mine.maxBranches, mine.maxStaff, mine.features.dataExport], ['growth', 2, 10, true]);
  // Someone buying Growth today gets the new values.
  forgetCatalogue();
  const today = await entitlementFor(planStore(cut, DEFAULT_DISCOUNTS), 'growth');
  assert.deepEqual([today.maxBranches, today.maxStaff, today.features.dataExport], [1, 4, false]);
  // The free plan is never bought, so it follows the current values at once.
  forgetCatalogue();
  const roomier = DEFAULT_TIERS.map(tier => tier.code === 'free' ? { ...tier, maxStaff: 2 } : tier);
  assert.equal((await businessEntitlement(planStore(roomier, DEFAULT_DISCOUNTS, null), 'business')).maxStaff, 2);
  forgetCatalogue();
});

test('a damaged stored entitlement is ignored rather than trusted', () => {
  assert.equal(readEntitlement(null), null);
  assert.equal(readEntitlement({ maxBranches: 5 }), null);
  assert.equal(readEntitlement({ maxBranches: -1, maxStaff: 3, ownerIncluded: false, features: { customers: true, reports: true, grossProfit: true, dataExport: true } }), null);
  assert.equal(readEntitlement({ maxBranches: 2, maxStaff: 3, ownerIncluded: false, features: { customers: true } }), null);
  const good = { maxBranches: 2, maxStaff: 3, ownerIncluded: false, features: { customers: true, reports: false, grossProfit: true, dataExport: false }, extra: 'ignored' };
  assert.deepEqual(readEntitlement(good), { maxBranches: 2, maxStaff: 3, ownerIncluded: false, features: { customers: true, reports: false, grossProfit: true, dataExport: false } });
});

test('expired or missing charges get the free tier; current paid tier is respected', async () => {
  let charge = null;
  const prisma = { subscriptionCharge: { findFirst: async () => charge } };
  assert.equal((await businessEntitlement(prisma, 'business')).tier, 'free');
  charge = { planCode: 'quarterly', periodEnd: new Date(Date.now() + 86400000) };
  assert.equal((await businessEntitlement(prisma, 'business')).tier, 'quarterly');
  charge = null; // Database filters out expired charges
  assert.equal((await businessEntitlement(prisma, 'business')).tier, 'free');
});

test('premium endpoints deny unentitled businesses when enforcement is on', async () => {
  const old = process.env.KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED;
  process.env.KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED = 'true';
  try {
    let charge = { planCode: 'quarterly', periodEnd: new Date(Date.now() + 86400000) };
    const prisma = { subscriptionCharge: { findFirst: async () => charge } };
    await requireSubscriptionFeature(prisma, 'business', 'reports');
    await assert.rejects(requireSubscriptionFeature(prisma, 'business', 'grossProfit'),
      /higher active KASSA subscription/);
    charge = { planCode: 'annual', periodEnd: new Date(Date.now() + 86400000) };
    await requireSubscriptionFeature(prisma, 'business', 'grossProfit');
    await requireSubscriptionFeature(prisma, 'business', 'dataExport');
    charge = null;
    await assert.rejects(requireSubscriptionFeature(prisma, 'business', 'customers'),
      /higher active KASSA subscription/);
  } finally {
    if (old === undefined) delete process.env.KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED;
    else process.env.KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED = old;
  }
});

test('owner and pending invites count toward staff capacity; branches have a hard ceiling', async () => {
  const old = process.env.KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED;
  process.env.KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED = 'true';
  try {
    const prisma = {
      subscriptionCharge: { findFirst: async () => ({
        planCode: 'monthly', periodEnd: new Date(Date.now() + 86400000),
      }) },
      businessMembership: { count: async () => 2 },
      staffInvitation: { count: async () => 1 },
      branch: { count: async () => 1 },
    };
    await assert.rejects(requireSubscriptionCapacity(prisma, 'business', 'staff'),
      /at most 3 staff account/);
    await assert.rejects(requireSubscriptionCapacity(prisma, 'business', 'branches'),
      /at most 1 branch/);
  } finally {
    if (old === undefined) delete process.env.KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED;
    else process.env.KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED = old;
  }
});

test('new paid tiers exclude owner, reserve pending staff invitations and ignore future periods', async () => {
  const old = process.env.KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED;
  process.env.KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED = 'true';
  try {
    let staff = 2;
    const prisma = {
      subscriptionCharge: { findFirst: async ({ where }) => {
        assert.ok(where.OR.some(p => p.periodStart?.lte instanceof Date));
        assert.ok(where.planCode.in.includes('starter_annual'));
        return { planCode: 'starter_annual', periodEnd: new Date(Date.now() + 86400000) };
      } },
      businessMembership: { count: async ({ where }) => {
        assert.deepEqual(where.role, { name: { not: 'Owner' } });
        return staff;
      } },
      staffInvitation: { count: async () => 0 },
      branch: { count: async () => 1 },
    };
    await requireSubscriptionCapacity(prisma, 'business', 'staff');
    staff = 3;
    await assert.rejects(requireSubscriptionCapacity(prisma, 'business', 'staff'), /excluding the owner/);
    await assert.rejects(requireSubscriptionCapacity(prisma, 'business', 'branches'), /at most 1 branch/);
    await requireSubscriptionFeature(prisma, 'business', 'dataExport');
  } finally {
    if (old === undefined) delete process.env.KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED;
    else process.env.KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED = old;
  }
});

test('capacity mutation uses serializable transaction and retries concurrent serialization conflicts', async () => {
  let attempts = 0, writes = 0;
  const tx = { branch: { create: async () => { writes++; return 'new-branch'; } } };
  const prisma = { $transaction: async (fn, options) => {
    assert.equal(options.isolationLevel, 'Serializable');
    attempts++;
    if (attempts < 3) throw Object.assign(Error('serialization conflict'), { code: 'P2034' });
    return fn(tx);
  } };
  assert.equal(await capacityTransaction(prisma, inner => inner.branch.create()), 'new-branch');
  assert.equal(attempts, 3);
  assert.equal(writes, 1);
  await assert.rejects(capacityTransaction({ $transaction: async () => { throw Object.assign(Error('serialization conflict'), { code: 'P2034' }); } }, async () => null), { status: 409 });
});
