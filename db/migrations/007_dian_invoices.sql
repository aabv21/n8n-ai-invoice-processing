-- DIAN electronic invoices, read from the XML in a supplier's ZIP with no model call.
-- invoices.cufe holds a DIAN invoice's CUFE, its duplicate key: save-invoice.sql's unique conflict
-- covers it, so a second event with the same CUFE saves nothing and comes back as a duplicate. NULL
-- for every other invoice (a model reading, a credit or debit note, a skip), and a unique index
-- keeps NULLs distinct, so they never collide.
-- invoices.extraction_path gains 'dian_xml', the source marker of an invoice read from its XML, and
-- processed_events.outcome gains 'unsupported', an attachment intake-email records but doesn't read
-- (neither a PDF nor a ZIP). Both CHECKs are the baseline's inline column constraints, under the
-- names Postgres gave them. Idempotent: IF NOT EXISTS and DROP ... IF EXISTS before each ADD.
-- NOTE: a plain CREATE UNIQUE INDEX blocks writes to invoices while it builds, which is brief at
-- this table's size; a large table would take CREATE UNIQUE INDEX CONCURRENTLY as a separate step,
-- since db-migrate runs each file in one transaction.
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS cufe text;
CREATE UNIQUE INDEX IF NOT EXISTS invoices_cufe_key ON invoices (cufe);

ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_extraction_path_check;
ALTER TABLE invoices ADD CONSTRAINT invoices_extraction_path_check CHECK (extraction_path IN ('text', 'vision', 'none', 'dian_xml'));

ALTER TABLE processed_events DROP CONSTRAINT IF EXISTS processed_events_outcome_check;
ALTER TABLE processed_events ADD CONSTRAINT processed_events_outcome_check CHECK (outcome IN ('ok', 'review', 'duplicate', 'unsupported'));
