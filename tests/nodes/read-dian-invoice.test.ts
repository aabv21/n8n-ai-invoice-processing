import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { NormalizedInvoice } from '../../src/lib/invoice.ts';
import { readDianXml } from '../../src/lib/dian-ubl.ts';
import { run, type ReadDianInput } from '../../src/nodes/read-dian-invoice.ts';
import { RULES, TODAY } from '../fixtures/invoice-1.ts';
import { runGenerated } from '../helpers/run-generated.ts';
import { nodeOf, workflowFile } from '../helpers/workflow-file.ts';

const ATTACHED = readFileSync('tests/fixtures/dian/attached-invoice.xml', 'utf8');
const CUFE = '874aa2167ffe7ba5ba74f3ab44139e03202f3b1266c2d6bd27118a53cbfa3b0e74c093dcf3e866fc613a490a99a6ebaa';
const INNER = ATTACHED.slice(ATTACHED.indexOf('<![CDATA[') + 9, ATTACHED.indexOf(']]>'));

const INVOICE: NormalizedInvoice = {
  supplier: 'Vidrimar Envases S.A.S.',
  supplier_tax_id: '9003731154',
  invoice_number: 'CEV1187',
  issue_date: '2026-10-05',
  due_date: '2026-11-04',
  currency: 'COP',
  subtotal: 1392000,
  tax: 264480,
  total: 1656480,
  line_items: [
    { line_no: 1, description: 'Glass jar 250 ml', quantity: 1200, unit_price: 950, line_total: 1140000 },
    { line_no: 2, description: 'Metal lid 63 mm', quantity: 1200, unit_price: 210, line_total: 252000 },
  ],
  confidence: 1,
};

// The PDF beside the XML, as its text layer reads: the same number, NIT and total.
const PRINTED = 'Vidrimar Envases S.A.S. NIT 900.373.115-4 Factura electrónica de venta No. CEV1187 Subtotal $ 1.392.000 IVA 19% $ 264.480 Total $ 1.656.480';
const input = (overrides: Partial<ReadDianInput> = {}): ReadDianInput => ({
  xml: ATTACHED, event_id: 'm7:attachment_0', received_at: '2026-10-30T15:00:00.000Z', rules: RULES, today: TODAY, pdf_key: 'file_1',
  pdf_text: PRINTED, ...overrides,
});

// Each case runs on the TypeScript source and on the jsCode generated into process-invoice.
const generated = () => String(nodeOf(workflowFile('process-invoice.json'), 'Read DIAN invoice').parameters.jsCode);
const variants: [string, (json: ReadDianInput) => unknown][] = [
  ['source', run],
  ['generated', (json) => (runGenerated(generated(), json) as { json: unknown }[])[0]!.json],
];

describe.each(variants)('Read DIAN invoice (%s)', (_label, read) => {
  test('an invoice whose PDF agrees with its XML is ok, read exactly (confidence 1), with no model, no cost, and its CUFE', () => {
    const document = readDianXml(ATTACHED);
    expect(read(input())).toEqual({
      status: 'ok', reasons: [], retry: false, invoice: INVOICE,
      raw: { ...(document.ok ? document.document : {}), printed_copy: { compared: true, missing: [] } },
      event_id: 'm7:attachment_0', received_at: '2026-10-30T15:00:00.000Z',
      path: 'dian_xml', model: null, attempt: 0, cost_usd: 0, cufe: CUFE, file_ext: 'pdf',
    });
  });

  // Nothing verifies the XML's signature, so its PDF is the second witness: a forged XML total
  // beside the supplier's genuine PDF goes to a person, never to ok.
  test('an XML whose total its PDF does not print goes to review as xml_pdf_mismatch', () => {
    const forged = ATTACHED.replace('>1656480.00</cbc:PayableAmount>', '>1756480.00</cbc:PayableAmount>')
      .replace('<cbc:TaxAmount currencyID="COP">264480.00</cbc:TaxAmount>\n    <cbc:RoundingAmount', '<cbc:TaxAmount currencyID="COP">364480.00</cbc:TaxAmount>\n    <cbc:RoundingAmount');
    const verdict = read(input({ xml: forged }));
    expect(verdict).toMatchObject({ status: 'review', reasons: ['xml_pdf_mismatch'], raw: { printed_copy: { compared: true, missing: ['total'] } } });
  });

  // Every amount ×100, so the forged XML adds up; the genuine copy prints its total with cents,
  // which strips to the same digits as the forged total but is a hundredth of its value.
  test('an XML whose every amount is 100 times its PDF\'s goes to review as xml_pdf_mismatch', () => {
    const scaled = ['1392000', '264480', '1656480', '1140000', '252000', '950', '210', '216600', '47880']
      .reduce((xml, amount) => xml.replaceAll(`>${amount}.00<`, `>${String(Number(amount) * 100)}.00<`), ATTACHED);
    const verdict = read(input({ xml: scaled, pdf_text: PRINTED.replace('Total $ 1.656.480', 'Total a pagar $ 1.656.480,00') }));
    expect(verdict).toMatchObject({ status: 'review', reasons: ['xml_pdf_mismatch'], invoice: { total: 165648000 }, raw: { printed_copy: { missing: ['total'] } } });
  });

  test('a PDF with no text layer cannot confirm the XML, so it goes to review as xml_pdf_mismatch', () =>
    expect(read(input({ pdf_text: '' }))).toMatchObject({ status: 'review', reasons: ['xml_pdf_mismatch'] }));

  test('a ZIP with the XML but no PDF goes to review as no_pdf_to_compare, filing the XML', () =>
    expect(read(input({ pdf_key: '', pdf_text: '' }))).toMatchObject({
      status: 'review', reasons: ['no_pdf_to_compare'], file_ext: 'xml', raw: { printed_copy: { compared: false, missing: [] } },
    }));

  test('the existing rules still run on the XML', () => {
    const wrongTotal = ATTACHED.replace('>1656480.00</cbc:PayableAmount>', '>1700000.00</cbc:PayableAmount>');
    // The PDF still prints the true total, so the cross-check flags it too.
    expect(read(input({ xml: wrongTotal }))).toMatchObject({ status: 'review', reasons: ['totals_mismatch', 'xml_pdf_mismatch'] });
    expect(read(input({ today: '2026-10-01' }))).toMatchObject({ status: 'review', reasons: ['issue_date_in_future'] });
    expect(read(input({ rules: { ...RULES, buyer_tax_id: '900.373.115-4' } }))).toMatchObject({ reasons: ['supplier_is_buyer', 'buyer_mismatch'] });
  });

  test("an invoice billed to another NIT goes to review; Magdaport's NIT with or without its check digit doesn't", () => {
    expect(read(input({ rules: { ...RULES, buyer_tax_id: '900.111.222-3' } }))).toMatchObject({ status: 'review', reasons: ['buyer_mismatch'] });
    expect(read(input({ rules: { ...RULES, buyer_tax_id: '901555210' } }))).toMatchObject({ status: 'ok', reasons: [] });
    const noBuyerId = ATTACHED.replace('<cbc:CompanyID schemeAgencyID="195" schemeID="1" schemeName="31">901555210</cbc:CompanyID>\n        <cbc:TaxLevelCode listName="48">O-13</cbc:TaxLevelCode>\n        <cac:TaxScheme><cbc:ID>01</cbc:ID><cbc:Name>IVA</cbc:Name></cac:TaxScheme>\n      </cac:PartyTaxScheme>\n    </cac:Party>\n  </cac:AccountingCustomerParty>', '</cac:PartyTaxScheme>\n    </cac:Party>\n  </cac:AccountingCustomerParty>');
    expect(noBuyerId).not.toBe(ATTACHED);
    // Fail closed: an e-invoice that names no buyer can't be shown to be Magdaport's.
    expect(read(input({ xml: noBuyerId }))).toMatchObject({ status: 'review', reasons: ['missing_buyer_tax_id'] });
  });

  test("a total the PDF prints only inside the buyer's NIT or the CUFE does not confirm the XML", () => {
    const printed = PRINTED.replace('Total $ 1.656.480', `Total pending CUFE: ${CUFE}`);
    expect(read(input({ pdf_text: printed }))).toMatchObject({ status: 'review', reasons: ['xml_pdf_mismatch'], raw: { printed_copy: { missing: ['total'] } } });
  });

  test.each([['CreditNote', 'credit_note'], ['DebitNote', 'debit_note']] as const)('a %s goes to review as %s, with its fields read', (root, reason) => {
    const note = INNER.replace('<Invoice ', `<${root} `).replace('</Invoice>', `</${root}>`).replaceAll('InvoiceLine>', `${root}Line>`)
      .replaceAll('InvoicedQuantity', root === 'CreditNote' ? 'CreditedQuantity' : 'DebitedQuantity')
      .replaceAll('LegalMonetaryTotal>', root === 'CreditNote' ? 'LegalMonetaryTotal>' : 'RequestedMonetaryTotal>');
    expect(read(input({ xml: note }))).toMatchObject({
      status: 'review', reasons: [reason], invoice: { ...INVOICE }, path: 'dian_xml', cufe: null,
    });
  });

  test('XML that is no DIAN invoice falls back to the PDF in the ZIP', () =>
    expect(read(input({ xml: '<ApplicationResponse><ID>1</ID></ApplicationResponse>' }))).toEqual({
      fallback: 'pdf', event_id: 'm7:attachment_0', received_at: '2026-10-30T15:00:00.000Z', why: 'not_an_invoice: root element is ApplicationResponse',
    }));

  test('with no PDF to fall back to, the ZIP goes to review as no_invoice_in_zip, filing the XML', () =>
    expect(read(input({ xml: '<AttachedDocument><ID>', pdf_key: '' }))).toEqual({
      skip_reason: 'no_invoice_in_zip', event_id: 'm7:attachment_0', received_at: '2026-10-30T15:00:00.000Z', file_ext: 'xml',
    }));

  test('XML that never arrived as text is not read', () =>
    expect(read(input({ xml: { not: 'text' } }))).toMatchObject({ fallback: 'pdf', why: 'malformed_xml: the XML did not arrive as text' }));
});
