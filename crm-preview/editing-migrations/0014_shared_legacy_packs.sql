-- Existing preview packs follow the same cross-service rule as new Xero packs.
-- Preserve purchased hours, dates and historical service references.
UPDATE service_packs SET universal=1,version=version+1,
 changed_by='migration:shared-service-packs',updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE universal=0;
