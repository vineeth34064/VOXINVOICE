ALTER TABLE "products" ADD COLUMN "catalogPriceMissing" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "invoice_drafts" ADD COLUMN "usesOwnerPricing" BOOLEAN NOT NULL DEFAULT false;
