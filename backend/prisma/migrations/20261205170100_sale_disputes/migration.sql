CREATE TABLE "SaleDispute" (
  "id" UUID NOT NULL,
  "saleId" UUID NOT NULL,
  "requesterId" UUID NOT NULL,
  "reason" VARCHAR(100) NOT NULL,
  "description" VARCHAR(700) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaleDispute_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SaleDispute_saleId_key" ON "SaleDispute"("saleId");
ALTER TABLE "SaleDispute" ADD CONSTRAINT "SaleDispute_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleDispute" ADD CONSTRAINT "SaleDispute_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
