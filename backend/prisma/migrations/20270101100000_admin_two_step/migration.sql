-- Two-step sign-in for the admin panel. Additive only.

-- The authenticator secret is stored encrypted. "Pending" holds a secret that
-- has been shown to the admin but not yet proved with a code.
ALTER TABLE "User"
  ADD COLUMN "adminTotpSecret" VARCHAR(200),
  ADD COLUMN "adminTotpPendingSecret" VARCHAR(200),
  ADD COLUMN "adminTotpEnrolledAt" TIMESTAMP(3),
  ADD COLUMN "adminTotpLastStep" INTEGER,
  ADD COLUMN "adminTotpFailedCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "adminTotpLockedUntil" TIMESTAMP(3);

-- One-time codes for an admin who has lost their phone. Only a hash is kept.
CREATE TABLE "AdminRecoveryCode" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "codeHash" CHAR(64) NOT NULL,
  "usedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdminRecoveryCode_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AdminRecoveryCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "AdminRecoveryCode_userId_idx" ON "AdminRecoveryCode"("userId");

-- Proof that a code was entered: the admin panel stays open for this long.
-- Only a hash of the token is kept.
CREATE TABLE "AdminSession" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "tokenHash" CHAR(64) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AdminSession_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AdminSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AdminSession_tokenHash_key" ON "AdminSession"("tokenHash");
CREATE INDEX "AdminSession_userId_idx" ON "AdminSession"("userId");
