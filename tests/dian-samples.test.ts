import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { readDianXml } from '../src/lib/dian-ubl.ts';
import type { SampleExpectation } from '../scripts/lib/sample-invoices.ts';
import { DIAN_SAMPLES, dianExpectations, renderDianZip } from '../scripts/lib/dian-samples.ts';
import { pdfText } from '../scripts/lib/pdf-text.ts';
import { readZip } from '../scripts/lib/zip.ts';
import { run as readDianInvoice } from '../src/nodes/read-dian-invoice.ts';
import { run as prepareRecord } from '../src/nodes/prepare-record.ts';
import { RULES } from './fixtures/invoice-1.ts';

const expected = JSON.parse(readFileSync('samples/dian/expected.json', 'utf8')) as { base_date: string; samples: SampleExpectation[] };
const zipOf = (file: string) => readZip(new Uint8Array(readFileSync(`samples/dian/${file}`)));
const dianCheckDigit = (digits: string): number => {
  const weights = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];
  // eslint-disable-next-line @typescript-eslint/no-misused-spread -- digits are ASCII 0-9, one UTF-16 code unit each; no surrogate pairs to mishandle
  const r = [...digits].reverse().reduce((sum, d, i) => sum + Number(d) * (weights[i] ?? 0), 0) % 11;
  return r > 1 ? 11 - r : r;
};

test('the six DIAN samples are listed in order, each with its expectation', () => {
  expect(expected.samples.map((s) => s.file)).toEqual(DIAN_SAMPLES.map((s) => s.file));
  expect(expected.samples.map((s) => s.file)).toEqual([
    'dian-01-invoice-with-pdf.zip', 'dian-02-invoice-xml-only.zip', 'dian-03-credit-note.zip', 'dian-04-pdf-only.zip', 'dian-05-no-invoice.zip',
    'dian-06-forged-xml-total.zip']);
  expect(expected.samples.map((s) => [s.outcome, s.review_reasons_include ?? []])).toEqual([
    ['ok', []], ['review', ['no_pdf_to_compare']], ['review', ['credit_note']], ['ok', []], ['review', ['no_invoice_in_zip']], ['review', ['xml_pdf_mismatch']]]);
});

test('the committed expectations and ZIPs are what a fresh render produces', async () => {
  expect(expected.samples).toEqual(dianExpectations(expected.base_date));
  for (const sample of DIAN_SAMPLES) {
    const fresh = await renderDianZip(sample, expected.base_date);
    expect(Buffer.from(fresh).equals(readFileSync(`samples/dian/${sample.file}`)), sample.file).toBe(true);
  }
});

test('every supplier NIT fails the DIAN check digit, so none can belong to a real company', () => {
  for (const { invoice } of DIAN_SAMPLES) {
    expect(invoice.supplier_tax_id_printed).toMatch(/^\d{3}\.\d{3}\.\d{3}-\d$/);
    const [body = '', dv = ''] = invoice.supplier_tax_id_printed.replace(/\./g, '').split('-');
    expect(dianCheckDigit(body), invoice.supplier).not.toBe(Number(dv));
  }
});

test('each ZIP holds the files its sample names: the AttachedDocument XML, the PDF, or neither', () => {
  const names = (file: string) => zipOf(file).map((e) => e.name.split('.').at(-1));
  expect(names('dian-01-invoice-with-pdf.zip')).toEqual(['xml', 'pdf']);
  expect(names('dian-02-invoice-xml-only.zip')).toEqual(['xml']);
  expect(names('dian-03-credit-note.zip')).toEqual(['xml', 'pdf']);
  expect(names('dian-04-pdf-only.zip')).toEqual(['pdf']);
  expect(names('dian-05-no-invoice.zip')).toEqual(['txt']);
  expect(names('dian-06-forged-xml-total.zip')).toEqual(['xml', 'pdf']);
  for (const file of ['dian-01-invoice-with-pdf.zip', 'dian-03-credit-note.zip', 'dian-04-pdf-only.zip', 'dian-06-forged-xml-total.zip']) {
    expect(new TextDecoder().decode(zipOf(file).find((e) => e.name.endsWith('.pdf'))!.data.subarray(0, 5))).toBe('%PDF-');
  }
});

// The XML each ZIP carries, and its PDF's text layer as the repo's own extraction reads it, run
// through the same Code nodes the workflow runs, give exactly what expected.json says the pipeline
// records.
describe.each(DIAN_SAMPLES.filter((s) => s.document !== null).map((s) => [s.file, s] as const))('%s', (file) => {
  const xml = new TextDecoder().decode(zipOf(file).find((e) => e.name.endsWith('.xml'))!.data);
  const want = expected.samples.find((s) => s.file === file)!;
  const pdf = zipOf(file).find((e) => e.name.endsWith('.pdf'));
  const pdfKey = pdf ? 'file_1' : '';

  test('is an AttachedDocument whose embedded document reads, with a CUFE only on an invoice', () => {
    const read = readDianXml(xml);
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.document.cufe === null).toBe(read.document.type !== 'Invoice');
  });

  test('reads to the outcome, invoice and Drive file name expected.json records', async () => {
    const pdf_text = pdf ? await pdfText(pdf.data) : '';
    const verdict = readDianInvoice({ xml, event_id: 'm:attachment_0', received_at: `${expected.base_date}T15:00:00Z`, rules: RULES, today: expected.base_date, pdf_key: pdfKey, pdf_text });
    expect(verdict).toMatchObject({ status: want.outcome, path: 'dian_xml', invoice: want.invoice });
    for (const reason of want.review_reasons_include ?? []) expect((verdict as { reasons: string[] }).reasons).toContain(reason);
    expect(prepareRecord(verdict as Parameters<typeof prepareRecord>[0]).file.name).toBe(want.drive_file_name);
  });
});
