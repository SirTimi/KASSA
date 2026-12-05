-- Preserve the best available estimate for existing sales. Original historic costs are not recoverable.
ALTER TABLE "SaleItem" ADD COLUMN "unitCostSnapshot" DECIMAL(14, 2);
UPDATE "SaleItem" AS item SET "unitCostSnapshot" = product."costPrice" FROM "Product" AS product WHERE product."id" = item."productId";
