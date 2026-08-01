-- AddColumn: Gigsberg integration fields on SecondaryQuery
ALTER TABLE "SecondaryQuery" ADD COLUMN IF NOT EXISTS "gigsbergEventUrl" TEXT;
ALTER TABLE "SecondaryQuery" ADD COLUMN IF NOT EXISTS "gigsbergEventId" INTEGER;
ALTER TABLE "SecondaryQuery" ADD COLUMN IF NOT EXISTS "gigsbergSection" TEXT;
ALTER TABLE "SecondaryQuery" ADD COLUMN IF NOT EXISTS "gigsbergPrice" INTEGER;
ALTER TABLE "SecondaryQuery" ADD COLUMN IF NOT EXISTS "gigsbergCurrency" TEXT;
