-- Seçilebilir kaynak site ve referans aralığı (docs/listing-pricing/source-site.md §5–6)

-- AlterTable: kaynak site önce boş eklenir, mevcut ilanlar etkinlik tipinden doldurulur (davranış değişmez)
ALTER TABLE "PricingListing" ADD COLUMN     "sourceSite" TEXT;
UPDATE "PricingListing" SET "sourceSite" = CASE WHEN "eventType" = 'FOOTBALL' THEN 'stubhub' ELSE 'viagogo' END;
ALTER TABLE "PricingListing" ALTER COLUMN "sourceSite" SET NOT NULL;

-- AlterTable: referans aralığı (75–125 = × 1,75 – × 2,25, bugünkü katsayılar)
ALTER TABLE "PricingListing" ADD COLUMN     "referenceHighDual" INTEGER NOT NULL DEFAULT 125,
ADD COLUMN     "referenceHighQuad" INTEGER NOT NULL DEFAULT 125,
ADD COLUMN     "referenceLowDual" INTEGER NOT NULL DEFAULT 75,
ADD COLUMN     "referenceLowQuad" INTEGER NOT NULL DEFAULT 75;

-- AlterTable: kayıt anındaki referans aralığı (grafikte bandın geçmişi)
ALTER TABLE "PricingPriceSnapshot" ADD COLUMN     "referenceHighDual" INTEGER,
ADD COLUMN     "referenceHighQuad" INTEGER,
ADD COLUMN     "referenceLowDual" INTEGER,
ADD COLUMN     "referenceLowQuad" INTEGER;
