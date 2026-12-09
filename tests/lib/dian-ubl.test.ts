import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { readDianXml, type DianDocument } from '../../src/lib/dian-ubl.ts';

const ATTACHED = readFileSync('tests/fixtures/dian/attached-invoice.xml', 'utf8');
const CUFE = '874aa2167ffe7ba5ba74f3ab44139e03202f3b1266c2d6bd27118a53cbfa3b0e74c093dcf3e866fc613a490a99a6ebaa';
/** The UBL Invoice the fixture embeds, as its own document. */
const INNER = ATTACHED.slice(ATTACHED.indexOf('<![CDATA[') + 9, ATTACHED.indexOf(']]>'));

const EXPECTED: DianDocument = {
  type: 'Invoice',
  cufe: CUFE,
  buyer_tax_id: '901555210-1',
  fields: {
    supplier: 'Vidrimar Envases S.A.S.',
    supplier_tax_id: '900373115-4',
    invoice_number: 'CEV1187',
    issue_date: '2026-10-05',
    due_date: '2026-11-04',
    currency: 'COP',
    subtotal: 1392000,
    tax: 264480,
    total: 1656480,
    line_items: [
      { description: 'Glass jar 250 ml', quantity: 1200, unit_price: 950, line_total: 1140000 },
      { description: 'Metal lid 63 mm', quantity: 1200, unit_price: 210, line_total: 252000 },
    ],
    confidence: 1,
  },
};

/** The fixture with its embedded invoice replaced by `invoice`, kept as CDATA. */
const attachedWith = (invoice: string) => ATTACHED.replace(INNER, invoice);
const readInner = (invoice: string) => {
  const read = readDianXml(attachedWith(invoice));
  if (!read.ok) throw new Error(`expected a document, got ${read.why}: ${read.detail}`);
  return read.document;
};

describe('readDianXml on an AttachedDocument', () => {
  test('maps the embedded invoice: parties, number, dates, currency, totals, lines, CUFE', () =>
    expect(readDianXml(ATTACHED)).toEqual({ ok: true, document: EXPECTED }));

  test('reads the same invoice when the container escapes it instead of using CDATA', () => {
    const escaped = INNER.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    expect(readDianXml(ATTACHED.replace(`<![CDATA[${INNER}]]>`, escaped))).toEqual({ ok: true, document: EXPECTED });
  });

  test('reads a bare UBL Invoice, not wrapped in an AttachedDocument', () =>
    expect(readDianXml(INNER)).toEqual({ ok: true, document: EXPECTED }));

  test('sums every document-level TaxTotal, and ignores line taxes and withholdings', () => {
    const inc = '<cac:TaxTotal><cbc:TaxAmount currencyID="COP">1000.50</cbc:TaxAmount></cac:TaxTotal>\n  <cac:WithholdingTaxTotal>';
    expect(readInner(INNER.replace('<cac:WithholdingTaxTotal>', inc)).fields.tax).toBe(265480.5);
  });

  test('a document with no TaxTotal states no tax', () => {
    const untaxed = INNER.replace(/<cac:TaxTotal>\s*<cbc:TaxAmount currencyID="COP">264480\.00[\s\S]*?<\/cac:TaxTotal>\s*<cac:WithholdingTaxTotal>/, '<cac:WithholdingTaxTotal>');
    expect(untaxed).not.toBe(INNER);
    expect(readInner(untaxed).fields.tax).toBe(0);
  });

  test('takes the due date from PaymentMeans when the invoice has no DueDate, and null with neither', () => {
    const noDueDate = INNER.replace('<cbc:DueDate>2026-11-04</cbc:DueDate>', '');
    expect(readInner(noDueDate).fields.due_date).toBe('2026-11-04');
    expect(readInner(noDueDate.replace('<cbc:PaymentDueDate>2026-11-04</cbc:PaymentDueDate>', '')).fields.due_date).toBeNull();
  });

  test('an amount that is not a plain decimal reads as null', () => {
    const fields = readInner(INNER.replace('>1656480.00</cbc:PayableAmount>', '>1.656.480,00</cbc:PayableAmount>')).fields;
    expect(fields.total).toBeNull();
    expect(fields.subtotal).toBe(1392000);
  });

  test('a NIT carries its check digit from schemeID; another ID type keeps the number alone', () => {
    expect(readInner(INNER).fields.supplier_tax_id).toBe('900373115-4');
    const cedula = INNER.replaceAll('schemeID="4" schemeName="31">900373115', 'schemeName="13">1012345678');
    expect(readInner(cedula).fields.supplier_tax_id).toBe('1012345678');
  });

  test('the supplier name falls back to the legal entity, then the trade name', () => {
    const noTaxSchemeName = INNER.replace('<cbc:RegistrationName>Vidrimar Envases S.A.S.</cbc:RegistrationName>\n        <cbc:CompanyID', '<cbc:CompanyID');
    expect(readInner(noTaxSchemeName).fields.supplier).toBe('Vidrimar Envases S.A.S.');
    const tradeOnly = noTaxSchemeName.replace('<cbc:RegistrationName>Vidrimar Envases S.A.S.</cbc:RegistrationName>\n        <cbc:CompanyID schemeAgencyID="195" schemeID="4"', '<cbc:CompanyID schemeAgencyID="195" schemeID="4"');
    expect(readInner(tradeOnly).fields.supplier).toBe('Vidrimar');
  });

  test('the CUFE is lowercased, falls back to the container, and is null when neither is a SHA-384', () => {
    expect(readInner(INNER.replace(`>${CUFE}</cbc:UUID>`, `>${CUFE.toUpperCase()}</cbc:UUID>`)).cufe).toBe(CUFE);
    const noInnerCufe = INNER.replace(`<cbc:UUID schemeID="1" schemeName="CUFE-SHA384">${CUFE}</cbc:UUID>`, '');
    expect(readInner(noInnerCufe).cufe).toBe(CUFE);
    const read = readDianXml(attachedWith(noInnerCufe).replace(`<cbc:UUID schemeName="CUFE-SHA384">${CUFE}</cbc:UUID>\n      <cbc:IssueDate>`, '<cbc:UUID schemeName="CUFE-SHA384">not-a-hash</cbc:UUID>\n      <cbc:IssueDate>'));
    expect(read.ok && read.document.cufe).toBeNull();
  });
});

describe('readDianXml on notes', () => {
  const note = (root: 'CreditNote' | 'DebitNote', line: string, quantity: string, totals: string) => `<?xml version="1.0"?>
<${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cac="urn:cac" xmlns:cbc="urn:cbc">
  <cbc:ID>NC77</cbc:ID>
  <cbc:UUID schemeName="CUDE-SHA384">${CUFE}</cbc:UUID>
  <cbc:IssueDate>2026-10-20</cbc:IssueDate>
  <cbc:DocumentCurrencyCode>COP</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyTaxScheme><cbc:RegistrationName>Vidrimar Envases S.A.S.</cbc:RegistrationName><cbc:CompanyID schemeID="4" schemeName="31">900373115</cbc:CompanyID></cac:PartyTaxScheme></cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party><cac:PartyTaxScheme><cbc:RegistrationName>Magdaport S.A.S.</cbc:RegistrationName><cbc:CompanyID schemeID="1" schemeName="31">901555210</cbc:CompanyID></cac:PartyTaxScheme></cac:Party></cac:AccountingCustomerParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="COP">19000.00</cbc:TaxAmount></cac:TaxTotal>
  <cac:${totals}><cbc:LineExtensionAmount currencyID="COP">100000.00</cbc:LineExtensionAmount><cbc:PayableAmount currencyID="COP">119000.00</cbc:PayableAmount></cac:${totals}>
  <cac:${line}><cbc:ID>1</cbc:ID><cbc:${quantity} unitCode="94">10</cbc:${quantity}><cbc:LineExtensionAmount currencyID="COP">100000.00</cbc:LineExtensionAmount><cac:Item><cbc:Description>Returned glass jars</cbc:Description></cac:Item><cac:Price><cbc:PriceAmount currencyID="COP">10000.00</cbc:PriceAmount></cac:Price></cac:${line}>
</${root}>`;
  const expectedFields = {
    supplier: 'Vidrimar Envases S.A.S.', supplier_tax_id: '900373115-4', invoice_number: 'NC77', issue_date: '2026-10-20', due_date: null,
    currency: 'COP', subtotal: 100000, tax: 19000, total: 119000,
    line_items: [{ description: 'Returned glass jars', quantity: 10, unit_price: 10000, line_total: 100000 }], confidence: 1,
  };

  test('a CreditNote reads its CreditNoteLine and LegalMonetaryTotal, with no CUFE', () =>
    expect(readInner(note('CreditNote', 'CreditNoteLine', 'CreditedQuantity', 'LegalMonetaryTotal')))
      .toEqual({ type: 'CreditNote', cufe: null, buyer_tax_id: '901555210-1', fields: expectedFields }));
  test('a DebitNote reads its DebitNoteLine and RequestedMonetaryTotal, with no CUFE', () =>
    expect(readInner(note('DebitNote', 'DebitNoteLine', 'DebitedQuantity', 'RequestedMonetaryTotal')))
      .toEqual({ type: 'DebitNote', cufe: null, buyer_tax_id: '901555210-1', fields: expectedFields }));
});

describe('readDianXml failures', () => {
  test.each([
    ['malformed XML', '<AttachedDocument><cbc:ID>', 'malformed_xml'],
    ['a DOCTYPE', '<!DOCTYPE a><AttachedDocument/>', 'malformed_xml'],
    ['another root element', '<ApplicationResponse><ID>1</ID></ApplicationResponse>', 'not_an_invoice'],
    ['a container with no attachment', '<AttachedDocument><ID>1</ID></AttachedDocument>', 'no_embedded_document'],
  ])('%s is not read', (_label, xml, why) => expect(readDianXml(xml)).toMatchObject({ ok: false, why }));

  test('a container that embeds an ApplicationResponse, not an invoice, is not read', () =>
    expect(readDianXml(attachedWith('<ApplicationResponse><ID>event</ID></ApplicationResponse>'))).toMatchObject({ ok: false, why: 'not_an_invoice' }));
  test('a container whose embedded invoice is malformed is not read', () =>
    expect(readDianXml(attachedWith('<Invoice><ID>1</Invoice>'))).toMatchObject({ ok: false, why: 'malformed_embedded_xml' }));
  test('a failure names its cause in detail', () => {
    const read = readDianXml('<AttachedDocument><cbc:ID>');
    expect(!read.ok && read.detail).toMatch(/unclosed/);
  });
});
