-- Who made each stock change (restock, opening stock, correction).
ALTER TABLE "StockMovement" ADD COLUMN "createdById" UUID;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Every change to a product's selling or cost price: who, when, from what to what.
CREATE TABLE "ProductPriceChange" (
  "id" UUID NOT NULL,
  "productId" UUID NOT NULL,
  "changedById" UUID,
  "oldSellingPrice" DECIMAL(14,2) NOT NULL,
  "newSellingPrice" DECIMAL(14,2) NOT NULL,
  "oldCostPrice" DECIMAL(14,2),
  "newCostPrice" DECIMAL(14,2),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProductPriceChange_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ProductPriceChange_productId_createdAt_idx" ON "ProductPriceChange"("productId", "createdAt");
ALTER TABLE "ProductPriceChange" ADD CONSTRAINT "ProductPriceChange_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProductPriceChange" ADD CONSTRAINT "ProductPriceChange_changedById_fkey"
  FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A retried onboarding request carries the same key and returns the same business.
ALTER TABLE "Business" ADD COLUMN "onboardingRequestId" UUID;
CREATE UNIQUE INDEX "Business_onboardingRequestId_key" ON "Business"("onboardingRequestId");

-- Refresh-token rotation: the token issued next, and the one just retired.
ALTER TABLE "AuthSession" ADD COLUMN "nextTokenHash" TEXT;
ALTER TABLE "AuthSession" ADD COLUMN "previousTokenHash" TEXT;
ALTER TABLE "AuthSession" ADD COLUMN "previousValidUntil" TIMESTAMP(3);
CREATE UNIQUE INDEX "AuthSession_nextTokenHash_key" ON "AuthSession"("nextTokenHash");
CREATE INDEX "AuthSession_previousTokenHash_idx" ON "AuthSession"("previousTokenHash");
