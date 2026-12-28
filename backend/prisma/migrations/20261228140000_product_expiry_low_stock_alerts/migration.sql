-- Optional expiry date on a product (pharmacies, food).
ALTER TABLE "Product" ADD COLUMN "expiryDate" DATE;

-- When the owner was last told this product is low in this branch. Cleared when
-- stock goes back above the product's low-stock level, so each drop alerts once.
ALTER TABLE "StockBalance" ADD COLUMN "lowStockNotifiedAt" TIMESTAMP(3);

-- Owner's switch for low-stock emails.
ALTER TABLE "Business" ADD COLUMN "lowStockEmails" BOOLEAN NOT NULL DEFAULT true;

-- Products that are already low when this ships are marked as told, so the
-- owner is not sent a burst of emails on the next sale of each one.
UPDATE "StockBalance" AS balance
SET "lowStockNotifiedAt" = CURRENT_TIMESTAMP
FROM "Product" AS product
WHERE product."id" = balance."productId"
  AND balance."quantity" <= product."lowStockThreshold";
