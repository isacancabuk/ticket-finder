-- Listing pricing motoru (docs/listing-pricing/backend-scheduler.md §8, §9, §16)
-- Şema değişiklikleri prisma migrate diff ile üretildi; en alttaki veri adımları elle eklendi.

-- AlterTable
ALTER TABLE "PricingListing" ADD COLUMN     "conditionsDual" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "conditionsQuad" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "decisionQuantity" INTEGER,
ADD COLUMN     "decisionRowId" TEXT,
ADD COLUMN     "decisionSite" TEXT,
ADD COLUMN     "decisionSiteDual" TEXT,
ADD COLUMN     "decisionSiteQuad" TEXT,
ADD COLUMN     "lastDecisionAt" TIMESTAMP(3),
ADD COLUMN     "statusChangedAt" TIMESTAMP(3),
ADD COLUMN     "statusDual" TEXT,
ADD COLUMN     "statusQuad" TEXT,
ADD COLUMN     "telegramNotify" BOOLEAN NOT NULL DEFAULT true,
ALTER COLUMN "status" SET DEFAULT 'NORMAL';

-- CreateTable
CREATE TABLE "PricingSiteState" (
    "id" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "site" TEXT NOT NULL,
    "nextCheckAt" TIMESTAMP(3) NOT NULL,
    "lastCheckedAt" TIMESTAMP(3),
    "lastSuccessAt" TIMESTAMP(3),
    "consecutiveErrors" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PricingSiteState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PricingCheckResult" (
    "id" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "site" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "success" BOOLEAN NOT NULL,
    "errorMessage" TEXT,
    "errorCategory" TEXT,
    "latencyMs" INTEGER,
    "requestCount" INTEGER,

    CONSTRAINT "PricingCheckResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PricingPriceSnapshot" (
    "id" TEXT NOT NULL,
    "pricingListingId" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "site" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isSource" BOOLEAN NOT NULL,
    "priceDual" INTEGER,
    "priceQuad" INTEGER,
    "listingCountDual" INTEGER NOT NULL DEFAULT 0,
    "listingCountQuad" INTEGER NOT NULL DEFAULT 0,
    "eventTotalListings" INTEGER,

    CONSTRAINT "PricingPriceSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PricingSiteState_site_nextCheckAt_idx" ON "PricingSiteState"("site", "nextCheckAt");

-- CreateIndex
CREATE UNIQUE INDEX "PricingSiteState_listingId_site_key" ON "PricingSiteState"("listingId", "site");

-- CreateIndex
CREATE INDEX "PricingCheckResult_listingId_site_checkedAt_idx" ON "PricingCheckResult"("listingId", "site", "checkedAt" DESC);

-- CreateIndex
CREATE INDEX "PricingCheckResult_checkedAt_idx" ON "PricingCheckResult"("checkedAt");

-- CreateIndex
CREATE INDEX "PricingPriceSnapshot_pricingListingId_site_checkedAt_idx" ON "PricingPriceSnapshot"("pricingListingId", "site", "checkedAt" DESC);

-- CreateIndex
CREATE INDEX "PricingPriceSnapshot_listingId_checkedAt_idx" ON "PricingPriceSnapshot"("listingId", "checkedAt");

-- AddForeignKey
ALTER TABLE "PricingPriceSnapshot" ADD CONSTRAINT "PricingPriceSnapshot_pricingListingId_fkey" FOREIGN KEY ("pricingListingId") REFERENCES "PricingListing"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ── Veri: status adları (§9 Karar 2) ─────────────────────────────────
UPDATE "PricingListing" SET "status" = 'NORMAL' WHERE "status" = 'STABLE';
UPDATE "PricingListing" SET "status" = 'PRICE_UP' WHERE "status" = 'UP';
UPDATE "PricingListing" SET "status" = 'PRICE_DOWN' WHERE "status" = 'DOWN';

-- ── Veri: mevcut listing'ler için iş satırları (§8 Karar 9, §16 Karar 5) ──
-- Durdurulmamış ve tarihi geçmemiş her listing için linki olan her site; Ticketmaster yalnızca konserlerde ve
-- desteklenen domain'lerde (FR / IT hariç, §14). İlk check'ler ilk 1 saate rastgele yayılır.
INSERT INTO "PricingSiteState" ("id", "listingId", "site", "nextCheckAt", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, l."listingId", s.site,
       CURRENT_TIMESTAMP + random() * INTERVAL '60 minutes', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (
  SELECT DISTINCT ON ("listingId") *
  FROM "PricingListing"
  ORDER BY "listingId", "createdAt"
) l
CROSS JOIN LATERAL (
  VALUES
    ('ticketmaster', CASE WHEN l."eventType" = 'CONCERT'
                           AND l."primaryEventUrl" ~* 'ticketmaster\.(de|es|nl|be|ch|se|pl|co\.uk|com\.mx)/'
                          THEN l."primaryEventUrl" END),
    ('viagogo', l."viagogoEventUrl"),
    ('stubhub', l."stubhubEventUrl"),
    ('gigsberg', l."gigsbergEventUrl"),
    ('vivid', l."vividEventUrl"),
    ('ticombo', l."ticomboEventUrl"),
    ('tixstock', l."tixstockEventUrl")
) AS s(site, url)
WHERE s.url IS NOT NULL AND s.url <> ''
  AND l."status" NOT IN ('STOPPED', 'EXPIRED')
  AND l."eventDate" >= to_char(CURRENT_DATE, 'YYYY-MM-DD');
