-- Etkinlik Hazırlık şablon tabloları (docs/event-prep/data-model.md). Mevcut tablolara dokunmaz.
-- CreateTable
CREATE TABLE "PrepTemplate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "broker" TEXT NOT NULL,
    "artist" TEXT,
    "city" TEXT,
    "venueName" TEXT,
    "ticketType" TEXT,
    "subTicketType" TEXT,
    "inHand" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "sentAt" TIMESTAMP(3),
    "mapId" TEXT,
    "copiedFromId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PrepTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrepTemplateEvent" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "tixstockEventId" TEXT NOT NULL,
    "eventName" TEXT NOT NULL,
    "eventDate" TEXT NOT NULL,
    "eventTime" TEXT,
    "dateToShip" TEXT NOT NULL,
    "mapUrl" TEXT,
    "layout" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PrepTemplateEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrepCategory" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "tixstockName" TEXT NOT NULL,
    "ourName" TEXT,
    "faceValue" INTEGER,
    "isFloor" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PrepCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrepGroup" (
    "id" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "restrictionIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PrepGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrepSectionAssignment" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "sectionName" TEXT NOT NULL,
    "groupId" TEXT,

    CONSTRAINT "PrepSectionAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrepGroupListing" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "firstSeat" INTEGER NOT NULL,
    "price" INTEGER,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PrepGroupListing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrepMap" (
    "id" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "content" BYTEA NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "sourceUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PrepMap_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PrepTemplate_status_idx" ON "PrepTemplate"("status");

-- CreateIndex
CREATE INDEX "PrepTemplate_broker_idx" ON "PrepTemplate"("broker");

-- CreateIndex
CREATE INDEX "PrepTemplate_venueName_idx" ON "PrepTemplate"("venueName");

-- CreateIndex
CREATE INDEX "PrepTemplateEvent_tixstockEventId_idx" ON "PrepTemplateEvent"("tixstockEventId");

-- CreateIndex
CREATE UNIQUE INDEX "PrepTemplateEvent_templateId_tixstockEventId_key" ON "PrepTemplateEvent"("templateId", "tixstockEventId");

-- CreateIndex
CREATE UNIQUE INDEX "PrepCategory_templateId_tixstockName_key" ON "PrepCategory"("templateId", "tixstockName");

-- CreateIndex
CREATE INDEX "PrepGroup_categoryId_idx" ON "PrepGroup"("categoryId");

-- CreateIndex
CREATE INDEX "PrepSectionAssignment_categoryId_idx" ON "PrepSectionAssignment"("categoryId");

-- CreateIndex
CREATE INDEX "PrepSectionAssignment_groupId_idx" ON "PrepSectionAssignment"("groupId");

-- CreateIndex
CREATE UNIQUE INDEX "PrepSectionAssignment_templateId_categoryId_sectionName_key" ON "PrepSectionAssignment"("templateId", "categoryId", "sectionName");

-- CreateIndex
CREATE INDEX "PrepGroupListing_groupId_idx" ON "PrepGroupListing"("groupId");

-- CreateIndex
CREATE UNIQUE INDEX "PrepMap_sha256_key" ON "PrepMap"("sha256");

-- AddForeignKey
ALTER TABLE "PrepTemplate" ADD CONSTRAINT "PrepTemplate_mapId_fkey" FOREIGN KEY ("mapId") REFERENCES "PrepMap"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrepTemplateEvent" ADD CONSTRAINT "PrepTemplateEvent_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "PrepTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrepCategory" ADD CONSTRAINT "PrepCategory_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "PrepTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrepGroup" ADD CONSTRAINT "PrepGroup_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "PrepCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrepSectionAssignment" ADD CONSTRAINT "PrepSectionAssignment_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "PrepTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrepSectionAssignment" ADD CONSTRAINT "PrepSectionAssignment_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "PrepCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrepSectionAssignment" ADD CONSTRAINT "PrepSectionAssignment_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "PrepGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrepGroupListing" ADD CONSTRAINT "PrepGroupListing_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "PrepGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

