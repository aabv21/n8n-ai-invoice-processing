// Turns every extraction outcome - a model's check result, a DIAN invoice read from its XML, or a
// skip taken before any reading ran - into one InvoiceRecord and builds the Drive file name for it,
// with the extension of the file that gets filed. Pure: no I/O, no clock.
import { invoiceFileName } from '../lib/file-name.ts';
import type { CheckOutput, DianVerdict, FileExtension, InvoiceRecord, SkipReason } from '../lib/invoice.ts';
import { emptyInvoice } from '../lib/util.ts';

/** A skip files the attachment as it came: a PDF unless `file_ext` says the ZIP or its XML. */
type SkipInput = { skip_reason: SkipReason; event_id: string; received_at: string; file_ext?: FileExtension };
type PrepareInput = CheckOutput | DianVerdict | SkipInput;

function isSkip(input: PrepareInput): input is SkipInput {
  return 'skip_reason' in input;
}

function isDian(input: CheckOutput | DianVerdict): input is DianVerdict {
  return input.path === 'dian_xml';
}

function recordOf(input: PrepareInput): { record: Omit<InvoiceRecord, 'file'>; extension: FileExtension } {
  if (isSkip(input)) {
    return {
      record: {
        status: 'review',
        reasons: [input.skip_reason],
        retry: false,
        invoice: emptyInvoice(),
        raw: null,
        event_id: input.event_id,
        received_at: input.received_at,
        path: 'none',
        model: null,
        attempt: 0,
        cost_usd: 0,
        cufe: null,
      },
      extension: input.file_ext ?? 'pdf',
    };
  }
  if (isDian(input)) {
    const { file_ext, ...record } = input;
    return { record, extension: file_ext };
  }
  return { record: { ...input, cufe: null }, extension: 'pdf' };
}

export function run(input: PrepareInput): InvoiceRecord {
  const { record, extension } = recordOf(input);
  const file = invoiceFileName({
    issue_date: record.invoice.issue_date,
    supplier: record.invoice.supplier,
    invoice_number: record.invoice.invoice_number,
    received_at: record.received_at,
    event_id: record.event_id,
    extension,
  });

  return { ...record, file };
}
