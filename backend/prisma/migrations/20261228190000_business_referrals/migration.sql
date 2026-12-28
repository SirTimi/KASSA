-- Referral scheme: each business can have a code to share, and a new business
-- remembers which business referred it. Additive; existing rows are untouched.
ALTER TABLE "Business" ADD COLUMN "referralCode" TEXT;
ALTER TABLE "Business" ADD COLUMN "referredByBusinessId" UUID;
ALTER TABLE "Business" ADD COLUMN "referredAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "Business_referralCode_key" ON "Business"("referralCode");
CREATE INDEX "Business_referredByBusinessId_idx" ON "Business"("referredByBusinessId");
ALTER TABLE "Business" ADD CONSTRAINT "Business_referredByBusinessId_fkey"
  FOREIGN KEY ("referredByBusinessId") REFERENCES "Business"("id") ON DELETE SET NULL ON UPDATE CASCADE;
