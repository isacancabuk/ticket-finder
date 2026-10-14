-- İlan kartı durumları: ACTIVE/PAUSED/CLOSED → STABLE/UP/DOWN/STOPPED/EXPIRED
UPDATE "PricingListing" SET "status" = 'STABLE' WHERE "status" = 'ACTIVE';
UPDATE "PricingListing" SET "status" = 'STOPPED' WHERE "status" IN ('PAUSED', 'CLOSED');

-- AlterTable
ALTER TABLE "PricingListing" ALTER COLUMN "status" SET DEFAULT 'STABLE';
