-- Fever (feverup.com) primary domain, site ve dinamik para birimi desteği
ALTER TYPE "Domain" ADD VALUE IF NOT EXISTS 'FEVER';
ALTER TYPE "Site" ADD VALUE IF NOT EXISTS 'FEVER';
ALTER TABLE "Query" ADD COLUMN IF NOT EXISTS "priceCurrency" TEXT;
