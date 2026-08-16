-- AlterTable
ALTER TABLE "SecondaryQuery" ADD COLUMN "tixstockEventUrl" TEXT,
ADD COLUMN "tixstockEventId" TEXT,
ADD COLUMN "tixstockSection" TEXT,
ADD COLUMN "tixstockPrice" INTEGER,
ADD COLUMN "tixstockCurrency" TEXT,
ADD COLUMN "tixstockFoundSection" TEXT,
ADD COLUMN "tixstockPlacesCount" INTEGER,
ADD COLUMN "tixstockTotalPlacesCount" INTEGER,
ADD COLUMN "tixstockError" TEXT;
