// Reads the DIAN e-invoice XML from a supplier's ZIP and turns it into one verdict, with no model
// call: the document's own fields, normalized and checked by the same rules as a model reply.
// Confidence 1 means "read exactly from the document", not "verified": nothing checks the XML's
// signature, so the PDF in the same ZIP is the second witness. Its text layer must show the XML's
// number, supplier NIT and total, or the invoice goes to review as xml_pdf_mismatch; with no PDF
// at all, as no_pdf_to_compare. A credit or debit note goes to review with its own reason, an
// invoice billed to another NIT as buyer_mismatch, and one that names no buyer NIT as
// missing_buyer_tax_id (fail closed: it can't be shown to be Magdaport's). XML that isn't a readable DIAN invoice falls
// back to the PDF in the same ZIP, or, with none, becomes a review record. Pure: no I/O, no clock -
// `rules`, `today` and the PDF's text arrive from the caller.
import { readDianXml, type DianDocumentType } from '../lib/dian-ubl.ts';
import type { DianVerdict, ReviewReason, ValidationRules } from '../lib/invoice.ts';
import { missingFromPrintedCopy } from '../lib/printed-copy.ts';
import { checkReading, isBuyerTaxId } from '../lib/validate-invoice.ts';

export interface ReadDianInput {
  /** The XML file's text, as Read XML extracted it. */
  xml: unknown;
  event_id: string;
  received_at: string;
  rules: ValidationRules;
  today: string;
  /** The ZIP's PDF binary key, or '' when the ZIP holds no PDF. */
  pdf_key: string;
  /** That PDF's text layer, as Read PDF text extracted it; '' when it has none or couldn't be read. */
  pdf_text: string;
}

export interface PdfFallback {
  fallback: 'pdf';
  event_id: string;
  received_at: string;
  /** Why the XML wasn't read, for the execution log. */
  why: string;
}

export interface NoInvoiceInZip {
  skip_reason: 'no_invoice_in_zip';
  event_id: string;
  received_at: string;
  file_ext: 'xml';
}

const NOTE_REASONS: Partial<Record<DianDocumentType, ReviewReason>> = { CreditNote: 'credit_note', DebitNote: 'debit_note' };

export function run(input: ReadDianInput): DianVerdict | PdfFallback | NoInvoiceInZip {
  const read = typeof input.xml === 'string' ? readDianXml(input.xml) : { ok: false as const, why: 'malformed_xml', detail: 'the XML did not arrive as text' };
  if (!read.ok) {
    return input.pdf_key !== ''
      ? { fallback: 'pdf', event_id: input.event_id, received_at: input.received_at, why: `${read.why}: ${read.detail}` }
      : { skip_reason: 'no_invoice_in_zip', event_id: input.event_id, received_at: input.received_at, file_ext: 'xml' };
  }

  const { document } = read;
  const { invoice, reasons: checked } = checkReading(document.fields, input.rules, input.today);
  const noteReason = NOTE_REASONS[document.type];
  const buyerReasons: ReviewReason[] =
    document.buyer_tax_id === null ? ['missing_buyer_tax_id'] : isBuyerTaxId(document.buyer_tax_id, input.rules.buyer_tax_id) ? [] : ['buyer_mismatch'];
  const compared = input.pdf_key !== '';
  const printed = { ...document.fields, buyer_tax_id: document.buyer_tax_id, cufe: document.cufe };
  const missing = compared ? missingFromPrintedCopy(printed, typeof input.pdf_text === 'string' ? input.pdf_text : '') : [];
  const printedCopyReason: ReviewReason[] = !compared ? ['no_pdf_to_compare'] : missing.length > 0 ? ['xml_pdf_mismatch'] : [];
  const reasons: ReviewReason[] = [
    ...(noteReason ? [noteReason] : []), ...checked, ...buyerReasons, ...printedCopyReason,
  ];

  return {
    status: reasons.length === 0 ? 'ok' : 'review',
    reasons,
    retry: false,
    invoice,
    raw: { ...document, printed_copy: { compared, missing } },
    event_id: input.event_id,
    received_at: input.received_at,
    path: 'dian_xml',
    model: null,
    attempt: 0,
    cost_usd: 0,
    cufe: document.cufe,
    file_ext: input.pdf_key !== '' ? 'pdf' : 'xml',
  };
}
