ALTER TABLE aftersales ALTER COLUMN quantity DROP NOT NULL;
ALTER TABLE aftersales ADD COLUMN request_kind text NOT NULL DEFAULT 'replacement';
