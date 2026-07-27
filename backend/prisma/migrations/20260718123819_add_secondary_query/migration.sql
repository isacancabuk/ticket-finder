-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "Domain" ADD VALUE 'ES';
ALTER TYPE "Domain" ADD VALUE 'NL';
ALTER TYPE "Domain" ADD VALUE 'PL';
ALTER TYPE "Domain" ADD VALUE 'BE';
ALTER TYPE "Domain" ADD VALUE 'SE';
ALTER TYPE "Domain" ADD VALUE 'CH';
ALTER TYPE "Domain" ADD VALUE 'MX';
ALTER TYPE "Domain" ADD VALUE 'FR';
ALTER TYPE "Domain" ADD VALUE 'FIFA';
ALTER TYPE "Domain" ADD VALUE 'FIFA_SHOP';
ALTER TYPE "Domain" ADD VALUE 'IT';
ALTER TYPE "Domain" ADD VALUE 'ANDRE';
ALTER TYPE "Domain" ADD VALUE 'HU';
ALTER TYPE "Domain" ADD VALUE 'STDEFRANCE';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "Site" ADD VALUE 'FIFA';
ALTER TYPE "Site" ADD VALUE 'ANDRE';
ALTER TYPE "Site" ADD VALUE 'TICKETONE';
ALTER TYPE "Site" ADD VALUE 'FUNCODE';
ALTER TYPE "Site" ADD VALUE 'FANSALE';
ALTER TYPE "Site" ADD VALUE 'STDEFRANCE';

-- DropIndex
DROP INDEX "Query_site_domain_eventId_section_key";

-- AlterTable
ALTER TABLE "CheckResult" ADD COLUMN     "foundSection" TEXT,
ADD COLUMN     "placesCount" INTEGER;

-- AlterTable
ALTER TABLE "Query" ADD COLUMN     "description" TEXT,
ADD COLUMN     "fifaProductId" TEXT,
ADD COLUMN     "foundSection" TEXT,
ADD COLUMN     "gogoPrice" INTEGER,
ADD COLUMN     "placesCount" INTEGER,
ADD COLUMN     "priority" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN     "salePriceCurrency" TEXT NOT NULL DEFAULT 'EUR',
ADD COLUMN     "saleSite" TEXT,
ADD COLUMN     "seanceDate" TEXT,
ADD COLUMN     "seanceId" TEXT,
ADD COLUMN     "tixPrice" INTEGER,
ALTER COLUMN "section" DROP NOT NULL,
ALTER COLUMN "maxPrice" DROP NOT NULL,
ALTER COLUMN "maxPrice" DROP DEFAULT;

-- CreateTable
CREATE TABLE "SecondaryQuery" (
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
CREATE TABLE "SecondaryCheckResult" (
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
CREATE INDEX "SecondaryQuery_orderNo_idx" ON "SecondaryQuery"("orderNo");

-- CreateIndex
CREATE INDEX "SecondaryQuery_status_isActive_lastCheckedAt_idx" ON "SecondaryQuery"("status", "isActive", "lastCheckedAt");

-- CreateIndex
CREATE INDEX "SecondaryCheckResult_queryId_idx" ON "SecondaryCheckResult"("queryId");

-- CreateIndex
CREATE INDEX "Query_domain_status_priority_lastCheckedAt_idx" ON "Query"("domain", "status", "priority", "lastCheckedAt");

-- AddForeignKey
ALTER TABLE "SecondaryCheckResult" ADD CONSTRAINT "SecondaryCheckResult_queryId_fkey" FOREIGN KEY ("queryId") REFERENCES "SecondaryQuery"("id") ON DELETE CASCADE ON UPDATE CASCADE;
