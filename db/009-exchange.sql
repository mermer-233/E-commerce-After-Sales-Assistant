ALTER TABLE proposals ADD COLUMN exchange jsonb;
ALTER TABLE replacements ADD COLUMN fulfilled_sku text;
ALTER TABLE replacements ADD COLUMN settlement jsonb;
