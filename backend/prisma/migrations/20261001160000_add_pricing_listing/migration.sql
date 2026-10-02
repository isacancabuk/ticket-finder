-- CreateTable
CREATE TABLE "PricingListing" (
    "id" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "eventName" TEXT NOT NULL,
    "eventFullName" TEXT NOT NULL,
    "eventDate" TEXT NOT NULL,
    "eventLocation" TEXT,
    "eventCountry" TEXT,
    "eventFootballLeague" TEXT,
    "eventFootballSeason" TEXT,
    "primaryEventUrl" TEXT,
    "primarySeanceId" TEXT,
    "viagogoEventUrl" TEXT,
    "viagogoEventId" TEXT,
    "stubhubEventUrl" TEXT,
    "stubhubEventId" TEXT,
    "vividEventUrl" TEXT,
    "gigsbergEventUrl" TEXT,
    "gigsbergEventId" TEXT,
    "ticomboEventUrl" TEXT,
    "tixstockEventUrl" TEXT,
    "tixstockEventId" TEXT,
    "tixstockMapUrl" TEXT,
    "category" TEXT NOT NULL,
    "listingPriceDual" INTEGER NOT NULL,
    "listingPriceQuad" INTEGER NOT NULL,
    "ticketmasterOriginalCategory" TEXT,
    "ticketmasterSections" TEXT,
    "viagogoOriginalCategory" TEXT,
    "viagogoSections" TEXT,
    "stubhubOriginalCategory" TEXT,
    "stubhubSections" TEXT,
    "vividOriginalCategory" TEXT,
    "vividSections" TEXT,
    "gigsbergOriginalCategory" TEXT,
    "gigsbergSections" TEXT,
    "ticomboOriginalCategory" TEXT,
    "ticomboSections" TEXT,
    "tixstockOriginalCategory" TEXT,
    "tixstockSections" TEXT,
    "description" TEXT,
    "brooker" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PricingListing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PricingListing_listingId_idx" ON "PricingListing"("listingId");

-- CreateIndex
CREATE INDEX "PricingListing_brooker_idx" ON "PricingListing"("brooker");

-- CreateIndex
CREATE INDEX "PricingListing_eventType_idx" ON "PricingListing"("eventType");

-- CreateIndex
CREATE INDEX "PricingListing_status_idx" ON "PricingListing"("status");
