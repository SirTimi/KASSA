-- Suspending a person's account from the admin panel. Additive only.
ALTER TABLE "User"
  ADD COLUMN "suspendedAt" TIMESTAMP(3),
  ADD COLUMN "suspendedReason" VARCHAR(500);
