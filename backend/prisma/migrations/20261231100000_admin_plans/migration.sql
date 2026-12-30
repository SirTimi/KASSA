-- Plans and pricing move from code into the database so admins can change
-- them, and every subscription payment records the limits and features it
-- bought so a later change never alters what a business already paid for.
-- Additive: nothing is dropped, and the seeded values equal the values that
-- were in the code.

CREATE TABLE "SubscriptionPlanTier" (
    "code" VARCHAR(24) NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "monthlyKobo" INTEGER NOT NULL,
    "maxBranches" INTEGER NOT NULL,
    "maxStaff" INTEGER NOT NULL,
    "ownerIncluded" BOOLEAN NOT NULL DEFAULT false,
    "customers" BOOLEAN NOT NULL DEFAULT true,
    "reports" BOOLEAN NOT NULL DEFAULT true,
    "grossProfit" BOOLEAN NOT NULL DEFAULT true,
    "dataExport" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SubscriptionPlanTier_pkey" PRIMARY KEY ("code")
);
INSERT INTO "SubscriptionPlanTier" ("code", "name", "monthlyKobo", "maxBranches", "maxStaff", "ownerIncluded", "customers", "reports", "grossProfit", "dataExport", "sortOrder") VALUES
  ('free',       'Free',            0,  1,  1, true,  false, false, false, false, 0),
  ('starter',    'Starter',    200000,  1,  3, false, true,  true,  true,  true,  1),
  ('growth',     'Growth',     500000,  2, 10, false, true,  true,  true,  true,  2),
  ('business',   'Business',  1000000,  5, 25, false, true,  true,  true,  true,  3),
  ('enterprise', 'Enterprise', 1800000, 10, 50, false, true,  true,  true,  true,  4);

CREATE TABLE "BillingSetting" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "quarterlyDiscountPercent" INTEGER NOT NULL DEFAULT 10,
    "annualDiscountPercent" INTEGER NOT NULL DEFAULT 20,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BillingSetting_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "BillingSetting_single_row" CHECK ("id" = 1)
);
INSERT INTO "BillingSetting" ("id") VALUES (1);

-- What a payment bought. Existing payments are filled in with the values in
-- force until now, so they keep them whatever is changed later.
ALTER TABLE "SubscriptionCharge" ADD COLUMN "entitlement" JSONB;
UPDATE "SubscriptionCharge" c
SET "entitlement" = jsonb_build_object(
      'maxBranches', t."maxBranches", 'maxStaff', t."maxStaff", 'ownerIncluded', t."ownerIncluded",
      'features', jsonb_build_object('customers', t."customers", 'reports', t."reports", 'grossProfit', t."grossProfit", 'dataExport', t."dataExport"))
FROM "SubscriptionPlanTier" t
WHERE t."code" <> 'free' AND c."planCode" LIKE t."code" || '\_%';

-- Admin panel: a role for each platform administrator, and a record of
-- everything an administrator changes.
ALTER TABLE "User" ADD COLUMN "adminRole" VARCHAR(12);
-- Existing support administrators keep exactly the access they have today
-- (reading and answering support). Nobody is given the power to change prices
-- by this migration: the first super admin is appointed deliberately, from
-- KASSA_BOOTSTRAP_ADMIN_EMAIL.
UPDATE "User" SET "adminRole" = 'SUPPORT' WHERE "isPlatformAdmin" = true;

CREATE TABLE "AdminAuditLog" (
    "id" UUID NOT NULL,
    "adminUserId" UUID,
    "adminEmail" TEXT NOT NULL,
    "action" VARCHAR(60) NOT NULL,
    "targetType" VARCHAR(40),
    "targetId" VARCHAR(80),
    "summary" VARCHAR(300) NOT NULL,
    "reason" VARCHAR(500),
    "before" JSONB,
    "after" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AdminAuditLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AdminAuditLog_createdAt_idx" ON "AdminAuditLog"("createdAt");
CREATE INDEX "AdminAuditLog_action_createdAt_idx" ON "AdminAuditLog"("action", "createdAt");
ALTER TABLE "AdminAuditLog" ADD CONSTRAINT "AdminAuditLog_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
