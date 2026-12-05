ALTER TABLE "SubscriptionCharge" ADD COLUMN "gatewayProvider" VARCHAR(16) NOT NULL DEFAULT 'PAYSTACK', ADD COLUMN "gatewayReference" VARCHAR(100);
-- Preserve every historical charge. Isolate pending invoices by provider and environment.
DROP INDEX "SubscriptionCharge_one_pending_per_business_idx";
CREATE UNIQUE INDEX "SubscriptionCharge_pending_provider_domain_idx" ON "SubscriptionCharge"("businessId", "gatewayProvider", "gatewayDomain") WHERE "status" = 'PENDING';
