-- Reports look up each sale's payment and scan a business's sales by date.
-- Without these, both become full-table reads as volume grows.
CREATE INDEX IF NOT EXISTS "Payment_saleId_idx" ON "Payment"("saleId");
CREATE INDEX IF NOT EXISTS "Sale_businessId_createdAt_idx" ON "Sale"("businessId", "createdAt");
