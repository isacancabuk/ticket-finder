-- Etkinlik Hazırlık: TixStock değişiklik tespiti (docs/event-prep/data-model.md). Sadece kolon ekler.
-- AlterTable
ALTER TABLE "PrepTemplate" ADD COLUMN     "candidateMapId" TEXT;

-- AlterTable
ALTER TABLE "PrepTemplateEvent" ADD COLUMN     "remote" JSONB,
ADD COLUMN     "remoteCheckedAt" TIMESTAMP(3);

-- AddForeignKey
ALTER TABLE "PrepTemplate" ADD CONSTRAINT "PrepTemplate_candidateMapId_fkey" FOREIGN KEY ("candidateMapId") REFERENCES "PrepMap"("id") ON DELETE SET NULL ON UPDATE CASCADE;

