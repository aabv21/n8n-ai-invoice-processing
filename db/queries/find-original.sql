-- Reads back the invoice that already holds a duplicate's CUFE, or else its supplier tax ID and
-- invoice number, in a statement of its own. save-invoice.sql reports the original too, but when two copies of one
-- invoice save at the same moment, the losing statement's snapshot can't see the winner's row and
-- reports none. This statement starts after that save returned, so its snapshot sees every row
-- committed by then. Always one row: NULLs when no invoice holds the key, which the caller treats
-- as a conflict (fail closed). issue_date goes out as YYYY-MM-DD text, never a JS Date. The
-- original's own supplier tax ID and number come back too: one found by its CUFE alone, under
-- another tax ID or number, is a conflict, not a duplicate.
-- Parameters, in order:
-- first: supplier_tax_id (text, normalized)
-- second: invoice_number (text, normalized)
-- third: cufe (text, a DIAN invoice's CUFE; '' or NULL for any other invoice)
SELECT o.id, o.supplier_tax_id, o.invoice_number, o.total, to_char(o.issue_date, 'YYYY-MM-DD') AS issue_date
FROM (SELECT 1) AS one
LEFT JOIN LATERAL (
  SELECT i.id, i.supplier_tax_id, i.invoice_number, i.total, i.issue_date
  FROM invoices i
  WHERE i.cufe = NULLIF($3::text, '') OR (i.supplier_tax_id = $1 AND i.invoice_number = $2)
  ORDER BY (i.cufe = NULLIF($3::text, '')) IS TRUE DESC, i.id
  LIMIT 1
) o ON true;
