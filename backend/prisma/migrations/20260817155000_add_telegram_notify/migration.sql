-- AlterTable
ALTER TABLE "SecondaryQuery" ADD COLUMN "telegramNotify" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Query" ADD COLUMN "telegramNotify" BOOLEAN NOT NULL DEFAULT true;
