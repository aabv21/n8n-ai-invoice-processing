import { expect, test } from 'vitest';
import { EMPTY_INVOICE, type CheckOutput, type DianVerdict } from '../../src/lib/invoice.ts';
import { VALID_INVOICE } from '../fixtures/invoice-1.ts';
import { run } from '../../src/nodes/prepare-record.ts';

const check: CheckOutput = {
  status: 'ok', reasons: [], retry: false, invoice: VALID_INVOICE, raw: {}, event_id: 'm1:attachment_0',
  received_at: '2026-10-30T15:00:00.000Z', path: 'text', model: 'claude-haiku-5-5', attempt: 1, cost_usd: 0.003,
};
test('adds the Drive name and folder to a check result, with no CUFE', () => expect(run(check)).toEqual({
  ...check, cufe: null, file: { name: '2026-10-02_bolsamar-empaques-sas_be-2041.pdf', folder: '2026/10' } }));
test('a skipped PDF costs nothing', () =>
  expect(run({ skip_reason: 'unreadable_pdf', event_id: 'm1:attachment_0', received_at: '2026-10-30T15:00:00.000Z' }).cost_usd).toBe(0));
test.each([['too_many_pages'], ['too_much_text'], ['unreadable_pdf']] as const)('%s becomes a review record without AI', (skip_reason) =>
  expect(run({ skip_reason, event_id: 'm1:attachment_0', received_at: '2026-10-30T15:00:00.000Z' })).toEqual({
    status: 'review', reasons: [skip_reason], retry: false, invoice: EMPTY_INVOICE, raw: null, path: 'none', model: null, attempt: 0, cost_usd: 0,
    event_id: 'm1:attachment_0', received_at: '2026-10-30T15:00:00.000Z', cufe: null,
    file: { name: '2026-10-30_unknown-supplier_msg-m1-attachment-0.pdf', folder: '2026/10' } }));

const dian: DianVerdict = {
  status: 'ok', reasons: [], retry: false, invoice: { ...VALID_INVOICE, confidence: 1 }, raw: { type: 'Invoice' }, event_id: 'm7:attachment_0',
  received_at: '2026-10-30T15:00:00.000Z', path: 'dian_xml', model: null, attempt: 0, cost_usd: 0, cufe: 'a'.repeat(96), file_ext: 'pdf',
};
test('a DIAN invoice keeps its CUFE and files its PDF', () => {
  const record = run(dian);
  expect(record).toEqual({
    status: 'ok', reasons: [], retry: false, invoice: dian.invoice, raw: { type: 'Invoice' }, event_id: 'm7:attachment_0',
    received_at: '2026-10-30T15:00:00.000Z', path: 'dian_xml', model: null, attempt: 0, cost_usd: 0, cufe: 'a'.repeat(96),
    file: { name: '2026-10-02_bolsamar-empaques-sas_be-2041.pdf', folder: '2026/10' },
  });
});
test('a DIAN invoice with no PDF in its ZIP files its XML', () =>
  expect(run({ ...dian, file_ext: 'xml' }).file.name).toBe('2026-10-02_bolsamar-empaques-sas_be-2041.xml'));
test.each([['unreadable_zip', 'zip'], ['no_invoice_in_zip', 'zip'], ['no_invoice_in_zip', 'xml']] as const)(
  '%s becomes a review record that files the %s', (skip_reason, file_ext) =>
    expect(run({ skip_reason, file_ext, event_id: 'm7:attachment_0', received_at: '2026-10-30T15:00:00.000Z' })).toMatchObject({
      status: 'review', reasons: [skip_reason], path: 'none', model: null, attempt: 0, cost_usd: 0, cufe: null,
      file: { name: `2026-10-30_unknown-supplier_msg-m7-attachment-0.${file_ext}`, folder: '2026/10' } }));
