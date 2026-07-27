-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "Domain" ADD VALUE IF NOT EXISTS 'ES';
ALTER TYPE "Domain" ADD VALUE IF NOT EXISTS 'NL';
ALTER TYPE "Domain" ADD VALUE IF NOT EXISTS 'PL';
ALTER TYPE "Domain" ADD VALUE IF NOT EXISTS 'BE';
ALTER TYPE "Domain" ADD VALUE IF NOT EXISTS 'SE';
ALTER TYPE "Domain" ADD VALUE IF NOT EXISTS 'CH';
ALTER TYPE "Domain" ADD VALUE IF NOT EXISTS 'MX';
ALTER TYPE "Domain" ADD VALUE IF NOT EXISTS 'FR';
ALTER TYPE "Domain" ADD VALUE IF NOT EXISTS 'FIFA';
ALTER TYPE "Domain" ADD VALUE IF NOT EXISTS 'FIFA_SHOP';
ALTER TYPE "Domain" ADD VALUE IF NOT EXISTS 'IT';
ALTER TYPE "Domain" ADD VALUE IF NOT EXISTS 'ANDRE';
ALTER TYPE "Domain" ADD VALUE IF NOT EXISTS 'HU';
ALTER TYPE "Domain" ADD VALUE IF NOT EXISTS 'STDEFRANCE';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "Site" ADD VALUE IF NOT EXISTS 'FIFA';
ALTER TYPE "Site" ADD VALUE IF NOT EXISTS 'ANDRE';
ALTER TYPE "Site" ADD VALUE IF NOT EXISTS 'TICKETONE';
ALTER TYPE "Site" ADD VALUE IF NOT EXISTS 'FUNCODE';
ALTER TYPE "Site" ADD VALUE IF NOT EXISTS 'FANSALE';
ALTER TYPE "Site" ADD VALUE IF NOT EXISTS 'STDEFRANCE';

-- DropIndex
DROP INDEX IF EXISTS "Query_site_domain_eventId_section_key";

-- AlterTable
ALTER TABLE "CheckResult" ADD COLUMN IF NOT EXISTS "foundSection" TEXT,
ADD COLUMN IF NOT EXISTS "placesCount" INTEGER;

-- AlterTable
ALTER TABLE "Query" ADD COLUMN IF NOT EXISTS "description" TEXT,
ADD COLUMN IF NOT EXISTS "fifaProductId" TEXT,
ADD COLUMN IF NOT EXISTS "foundSection" TEXT,
ADD COLUMN IF NOT EXISTS "gogoPrice" INTEGER,
ADD COLUMN IF NOT EXISTS "placesCount" INTEGER,
ADD COLUMN IF NOT EXISTS "priority" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN IF NOT EXISTS "salePriceCurrency" TEXT NOT NULL DEFAULT 'EUR',
ADD COLUMN IF NOT EXISTS "saleSite" TEXT,
ADD COLUMN IF NOT EXISTS "seanceDate" TEXT,
ADD COLUMN IF NOT EXISTS "seanceId" TEXT,
ADD COLUMN IF NOT EXISTS "tixPrice" INTEGER,
ALTER COLUMN "section" DROP NOT NULL,
ALTER COLUMN "maxPrice" DROP NOT NULL,
ALTER COLUMN "maxPrice" DROP DEFAULT;

-- CreateTable
CREATE TABLE IF NOT EXISTS "SecondaryQuery" (
    "id" TEXT NOT NULL,
    "orderNo" TEXT NOT NULL DEFAULT '',
    "eventUrl" TEXT NOT NULL,
    "eventName" TEXT,
    "eventDate" TEXT,
    "section" TEXT,
    "minSeats" INTEGER NOT NULL DEFAULT 1,
    "maxPrice" INTEGER,
    "salePrice" INTEGER,
    "saleSite" TEXT,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "status" "QueryStatus" NOT NULL DEFAULT 'FINDING',
    "lastCheckedAt" TIMESTAMP(3),
    "isAvailable" BOOLEAN NOT NULL DEFAULT false,
    "foundPrice" INTEGER,
    "priceExceeded" BOOLEAN NOT NULL DEFAULT false,
    "lastErrorMessage" TEXT,
    "foundSection" TEXT,
    "placesCount" INTEGER,
    "foundQuantity" INTEGER,
    "viagogoPrice" INTEGER,
    "viagogoCurrency" TEXT,
    "priority" INTEGER NOT NULL DEFAULT 5,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SecondaryQuery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "SecondaryCheckResult" (
    "id" TEXT NOT NULL,
    "queryId" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "QueryStatus" NOT NULL,
    "isAvailable" BOOLEAN NOT NULL,
    "foundPrice" INTEGER,
    "priceExceeded" BOOLEAN NOT NULL DEFAULT false,
    "foundSection" TEXT,
    "placesCount" INTEGER,
    "foundQuantity" INTEGER,
    "site" TEXT,
    "errorMessage" TEXT,
    "latencyMs" INTEGER,

    CONSTRAINT "SecondaryCheckResult_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SecondaryQuery_orderNo_idx" ON "SecondaryQuery"("orderNo");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SecondaryQuery_status_isActive_lastCheckedAt_idx" ON "SecondaryQuery"("status", "isActive", "lastCheckedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SecondaryCheckResult_queryId_idx" ON "SecondaryCheckResult"("queryId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Query_domain_status_priority_lastCheckedAt_idx" ON "Query"("domain", "status", "priority", "lastCheckedAt");

-- AddForeignKey (safe: will error harmlessly if already exists, wrapped below)
DO $$ BEGIN
  ALTER TABLE "SecondaryCheckResult" ADD CONSTRAINT "SecondaryCheckResult_queryId_fkey" FOREIGN KEY ("queryId") REFERENCES "SecondaryQuery"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
