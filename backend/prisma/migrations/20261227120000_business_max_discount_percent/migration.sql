-- Highest sale discount (percent of subtotal) that staff with the
-- "Apply discounts" permission may give. The business owner is not limited.
ALTER TABLE "Business" ADD COLUMN "maxDiscountPercent" INTEGER NOT NULL DEFAULT 10;
