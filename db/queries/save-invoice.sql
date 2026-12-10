-- Saves a checked invoice and its line items once per event. Replaying the same event (a node
-- retry, or an owner retry from the n8n UI) returns the row it already saved instead of a second
-- one; a different event claiming the same supplier tax ID and invoice number, or the same CUFE
-- under that same tax ID and number, is reported as a duplicate of the invoice that already holds
-- it, instead of raising a constraint error. A CUFE match alone is not a duplicate: a CUFE another
-- invoice holds under a different tax ID or number is a conflict (a forged CUFE must not suppress a
-- genuine invoice), so the new invoice is saved without the CUFE, as review with cufe_conflict.
-- Parameters, in order:
-- first: event_id (text, the invoice's source_event_id)
-- second: gmail_message_id (text)
-- third: received_at (timestamptz)
-- fourth: status (text: 'ok' | 'review')
-- fifth: review_reasons (text, a JSON array of reason strings, e.g. '[]' or '["totals_mismatch"]')
-- sixth: extraction_path (text: 'text' | 'vision' | 'none')
-- seventh: model (text, nullable)
-- eighth: attempts (smallint)
-- ninth: invoice (text, a NormalizedInvoice JSON object, including its line_items array)
-- tenth: raw_extraction (text, a JSON value, or NULL)
-- eleventh: drive_file_name (text)
-- twelfth: drive_folder (text)
-- thirteenth: ai_cost_usd (numeric, the extraction's AI cost in USD; kept on the event even when the
--   invoice is a duplicate and no row is inserted)
-- fourteenth: cufe (text, a DIAN invoice's CUFE read from its XML; '' or NULL for any other invoice)
WITH replay AS (
  SELECT id FROM invoices WHERE source_event_id = $1
),
fields AS (
  SELECT *
  FROM jsonb_to_record($9::jsonb) AS f(
    supplier text, supplier_tax_id text, invoice_number text,
    issue_date date, due_date date, currency text,
    subtotal numeric(18,2), tax numeric(18,2), total numeric(18,2),
    confidence numeric(4,3)
  )
),
-- True when another invoice already holds this CUFE under a different supplier tax ID or number.
conflict AS (
  SELECT EXISTS (
    SELECT 1 FROM invoices h, fields f
    WHERE h.cufe = NULLIF($14::text, '')
      AND (h.supplier_tax_id IS DISTINCT FROM f.supplier_tax_id OR h.invoice_number IS DISTINCT FROM f.invoice_number)
  ) AS cufe_conflict
),
inserted AS (
  INSERT INTO invoices (
    source_event_id, gmail_message_id, received_at, status, review_reasons,
    supplier, supplier_tax_id, invoice_number, issue_date, due_date, currency,
    subtotal, tax, total, confidence,
    extraction_path, model, attempts, raw_extraction, drive_file_name, drive_folder, cufe
  )
  SELECT
    $1, $2, $3::timestamptz,
    CASE WHEN c.cufe_conflict THEN 'review' ELSE $4 END,
    ARRAY(SELECT jsonb_array_elements_text($5::jsonb)) || CASE WHEN c.cufe_conflict THEN ARRAY['cufe_conflict'] ELSE '{}'::text[] END,
    f.supplier, f.supplier_tax_id, f.invoice_number, f.issue_date, f.due_date, f.currency,
    f.subtotal, f.tax, f.total, f.confidence,
    $6, $7, $8::smallint, $10::jsonb, $11, $12,
    CASE WHEN c.cufe_conflict THEN NULL ELSE NULLIF($14::text, '') END
  FROM fields f CROSS JOIN conflict c
  WHERE NOT EXISTS (SELECT 1 FROM replay)
  ON CONFLICT DO NOTHING
  RETURNING id
),
-- A data-modifying CTE runs whether or not the final SELECT reads it, so the cost is kept on a
-- replay and on a duplicate too. GREATEST: a lower figure never replaces a higher one already saved.
cost AS (
  UPDATE processed_events SET ai_cost_usd = GREATEST(ai_cost_usd, $13::numeric)
  WHERE source = 'gmail' AND event_id = $1
  RETURNING event_id
),
items AS (
  INSERT INTO invoice_items (invoice_id, line_no, description, quantity, unit_price, line_total)
  SELECT inserted.id, li.line_no, li.description, li.quantity, li.unit_price, li.line_total
  FROM inserted
  CROSS JOIN LATERAL jsonb_to_recordset($9::jsonb -> 'line_items') AS li(
    line_no smallint, description text, quantity numeric(14,3), unit_price numeric(18,4), line_total numeric(18,2)
  )
  RETURNING invoice_id
)
SELECT
  (replay.id IS NOT NULL OR inserted.id IS NOT NULL) AS saved,
  COALESCE(replay.id, inserted.id) AS invoice_id,
  CASE WHEN replay.id IS NULL AND inserted.id IS NULL THEN dup.id END AS duplicate_of,
  -- The original's total and issue date, so the caller can tell a genuine re-send from a forged
  -- copy with the same supplier tax ID and invoice number (Review, not a silent Duplicate).
  -- issue_date goes out as YYYY-MM-DD text (to_char, not ::text, whatever the server's DateStyle): the Postgres node
  -- parses a `date` into a JS Date, which would never equal the extracted ISO date string.
  CASE WHEN replay.id IS NULL AND inserted.id IS NULL THEN dup.total END AS duplicate_of_total,
  CASE WHEN replay.id IS NULL AND inserted.id IS NULL THEN to_char(dup.issue_date, 'YYYY-MM-DD') END AS duplicate_of_issue_date,
  (SELECT count(*)::int FROM items) AS item_count,
  -- True when the CUFE was dropped for review as a conflict; Look up the original then goes by key.
  (SELECT cufe_conflict FROM conflict) AS cufe_conflict
FROM fields f
LEFT JOIN replay ON true
LEFT JOIN inserted ON true
-- The invoice the duplicate collided with: the one holding its CUFE first (unless that CUFE was a
-- conflict and so never saved), else the one holding its supplier tax ID and invoice number. LIMIT 1
-- keeps the result one row when the two keys name two different invoices.
LEFT JOIN LATERAL (
  SELECT d.id, d.total, d.issue_date
  FROM invoices d
  WHERE (d.cufe = NULLIF($14::text, '') AND NOT (SELECT cufe_conflict FROM conflict))
     OR (d.supplier_tax_id = f.supplier_tax_id AND d.invoice_number = f.invoice_number)
  ORDER BY (d.cufe = NULLIF($14::text, '')) IS TRUE DESC, d.id
  LIMIT 1
) dup ON replay.id IS NULL AND inserted.id IS NULL;
