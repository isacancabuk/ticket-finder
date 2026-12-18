-- My Listings tabloları (docs/my-listings/data-model.md). Mevcut tablolara dokunmaz.
-- CreateTable
CREATE TABLE "MyListingEvent" (
    "id" TEXT NOT NULL,
    "tixstockEventId" TEXT NOT NULL,
    "eventName" TEXT NOT NULL,
    "eventDate" TEXT NOT NULL,
    "eventTime" TEXT,
    "venueName" TEXT,
    "layout" JSONB NOT NULL,
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MyListingEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MyListing" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "tixstockListingId" TEXT NOT NULL,
    "card" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "tixstockCategoryId" TEXT NOT NULL,
    "tixstockSectionId" TEXT,
    "categoryName" TEXT,
    "sectionName" TEXT,
    "row" TEXT,
    "firstSeat" TEXT,
    "quantityAvailable" INTEGER NOT NULL,
    "quantitySold" INTEGER NOT NULL DEFAULT 0,
    "splitType" TEXT,
    "price" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "faceValue" INTEGER,
    "faceValueCurrency" TEXT,
    "ticketType" TEXT,
    "subTicketType" TEXT,
    "inHand" BOOLEAN NOT NULL DEFAULT false,
    "dateToShip" TEXT,
    "restrictionIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "exchangeIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MyListing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MyListingEvent_tixstockEventId_key" ON "MyListingEvent"("tixstockEventId");

-- CreateIndex
CREATE INDEX "MyListingEvent_eventDate_idx" ON "MyListingEvent"("eventDate");

-- CreateIndex
CREATE UNIQUE INDEX "MyListing_tixstockListingId_key" ON "MyListing"("tixstockListingId");

-- CreateIndex
CREATE INDEX "MyListing_eventId_status_idx" ON "MyListing"("eventId", "status");

-- AddForeignKey
ALTER TABLE "MyListing" ADD CONSTRAINT "MyListing_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "MyListingEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

