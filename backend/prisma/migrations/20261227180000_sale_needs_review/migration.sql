-- An offline sale that did not match the live catalogue is held for the owner
-- instead of being rejected. It is not revenue and moves no stock until approved.
ALTER TYPE "SaleStatus" ADD VALUE IF NOT EXISTS 'NEEDS_REVIEW';
