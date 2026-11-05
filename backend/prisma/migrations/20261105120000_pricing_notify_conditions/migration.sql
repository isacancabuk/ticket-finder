-- AlterTable
ALTER TABLE "PricingListing" ADD COLUMN     "telegramMutedConditions" TEXT[] DEFAULT ARRAY[]::TEXT[];

