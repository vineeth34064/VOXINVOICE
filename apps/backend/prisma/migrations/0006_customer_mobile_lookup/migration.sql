CREATE INDEX "customers_business_mobile_lookup_idx" ON "customers" (
  "businessId", (regexp_replace(regexp_replace("mobile", '[^0-9]', '', 'g'), '^(91|0)(?=[0-9]{10}$)', ''))
) WHERE "status" = 'ACTIVE' AND "mobile" IS NOT NULL;
