// Synthetic DIAN e-invoice ZIPs, in the layout a Colombian supplier emails: one ZIP holding the
// AttachedDocument XML (the UBL 2.1 Invoice or CreditNote embedded as CDATA, beside the DIAN
// ApplicationResponse) and, optionally, the printed PDF. Every company and NIT is invented (each
// check digit fails, as in sample-invoices.ts), the CUFEs are SHA-384 digests of the sample's own
// fields, and nothing is signed: ProfileExecutionID 2 is DIAN's test environment. Supports
// samples/dian/ and its expected.json, which `pnpm run scenarios -- --expected` grades.
import { createHash } from 'node:crypto';
import { invoiceFileName } from '../../src/lib/file-name.ts';
import type { FileExtension } from '../../src/lib/invoice.ts';
import { renderInvoicePdf } from './invoice-pdf.ts';
import {
  BUYER, expectedInvoice, lineTotalOf, offsetDate, printedTotalOf, subtotalOf, taxOf,
  type SampleExpectation, type SampleInvoice,
} from './sample-invoices.ts';
import { writeZip, type ZipEntry } from './zip.ts';

export interface DianSample {
  file: string;
  /** The UBL document the AttachedDocument embeds, or null for a ZIP with no XML. */
  document: 'Invoice' | 'CreditNote' | null;
  /** Whether the ZIP carries the printed PDF. */
  pdf: boolean;
  /** Any other file the ZIP holds. */
  other?: { name: string; text: string };
  /** What the printed PDF shows. */
  invoice: SampleInvoice;
  /** What the XML says, when a forged XML disagrees with its genuine PDF; missing means the same as the PDF. */
  xml_invoice?: SampleInvoice;
  expected: Pick<SampleExpectation, 'outcome' | 'path' | 'review_reasons_include'> & { filed?: FileExtension };
}

const DEFAULTS = {
  currency: 'COP',
  tax_label: 'IVA 19%',
  tax_rate: 0.19,
  date_style: 'iso',
  lines_per_page: 10,
} as const;

const LITORENVASES = {
  supplier: 'Litorenvases S.A.S.',
  supplier_tax_id_printed: '901.492.730-8',
  supplier_address: 'Calle 77 # 68-40, Barranquilla',
} as const;

const FORGED_PRINTED: SampleInvoice = {
  ...DEFAULTS, file: 'unused.pdf', supplier: 'Tintamarea S.A.S.', supplier_tax_id_printed: '900.826.351-1',
  supplier_address: 'Carrera 38 # 30-12, Barranquilla', invoice_number: 'TMR915', issue_offset_days: -4, due_offset_days: 4,
  lines: [{ description: 'Flexographic ink, magenta, 20 kg', quantity: 4, unit_price: 386000 }],
};

export const DIAN_SAMPLES: readonly DianSample[] = [
  {
    file: 'dian-01-invoice-with-pdf.zip',
    document: 'Invoice',
    pdf: true,
    invoice: {
      ...DEFAULTS, ...LITORENVASES, file: 'unused.pdf', invoice_number: 'LE4410', issue_offset_days: -12, due_offset_days: 3,
      lines: [
        { description: 'PET bottle 500 ml', quantity: 2400, unit_price: 310 },
        { description: 'Screw cap 28 mm', quantity: 2400, unit_price: 45 },
      ],
    },
    expected: { outcome: 'ok', path: 'dian_xml', filed: 'pdf' },
  },
  {
    file: 'dian-02-invoice-xml-only.zip',
    document: 'Invoice',
    pdf: false,
    invoice: {
      ...DEFAULTS, file: 'unused.pdf', supplier: 'Tintamarea S.A.S.', supplier_tax_id_printed: '900.826.351-1',
      supplier_address: 'Carrera 38 # 30-12, Barranquilla', invoice_number: 'TMR912', issue_offset_days: -9, due_offset_days: 5,
      lines: [{ description: 'Flexographic ink, cyan, 20 kg', quantity: 4, unit_price: 386000 }],
    },
    // Nothing verifies the XML's signature, so an XML with no PDF to check it against goes to a person.
    expected: { outcome: 'review', path: 'dian_xml', review_reasons_include: ['no_pdf_to_compare'], filed: 'xml' },
  },
  {
    file: 'dian-03-credit-note.zip',
    document: 'CreditNote',
    pdf: true,
    invoice: {
      ...DEFAULTS, ...LITORENVASES, file: 'unused.pdf', invoice_number: 'NCLE77', kind: 'credit_note', issue_offset_days: -6, due_offset_days: 0,
      lines: [{ description: 'Return: PET bottle 500 ml', quantity: 200, unit_price: 310 }],
    },
    expected: { outcome: 'review', path: 'dian_xml', review_reasons_include: ['credit_note'], filed: 'pdf' },
  },
  {
    file: 'dian-04-pdf-only.zip',
    document: null,
    pdf: true,
    invoice: {
      ...DEFAULTS, file: 'unused.pdf', supplier: 'Ferrebrisa S.A.S.', supplier_tax_id_printed: '901.037.468-2',
      supplier_address: 'Calle 30 # 43-71, Barranquilla', invoice_number: 'FB-2210', issue_offset_days: -15, due_offset_days: 6,
      lines: [
        { description: 'Pallet jack wheel', quantity: 8, unit_price: 64000 },
        { description: 'Steel strapping coil', quantity: 3, unit_price: 152000 },
      ],
    },
    expected: { outcome: 'ok', path: 'text', filed: 'pdf' },
  },
  {
    file: 'dian-05-no-invoice.zip',
    document: null,
    pdf: false,
    other: { name: 'leame.txt', text: 'Synthetic sample: a ZIP that holds neither an e-invoice XML nor a PDF.\n' },
    invoice: { ...DEFAULTS, ...LITORENVASES, file: 'unused.pdf', invoice_number: 'none', issue_offset_days: 0, due_offset_days: 0, lines: [] },
    expected: { outcome: 'review', path: 'none', review_reasons_include: ['no_invoice_in_zip'] },
  },
  {
    // A forged XML beside the supplier's genuine PDF: the XML is self-consistent (its lines, tax and
    // total add up), so only the printed copy shows it was raised.
    file: 'dian-06-forged-xml-total.zip',
    document: 'Invoice',
    pdf: true,
    invoice: FORGED_PRINTED,
    xml_invoice: { ...FORGED_PRINTED, lines: [{ description: 'Flexographic ink, magenta, 20 kg', quantity: 4, unit_price: 486000 }] },
    expected: { outcome: 'review', path: 'dian_xml', review_reasons_include: ['xml_pdf_mismatch'], filed: 'pdf' },
  },
];

const NS = [
  'xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"',
  'xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"',
  'xmlns:ds="http://www.w3.org/2000/09/xmldsig#"',
  'xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"',
].join(' ');
const DIAN_AGENCY = 'schemeAgencyID="195" schemeAgencyName="CO, DIAN (Dirección de Impuestos y Aduanas Nacionales)"';
const SIGNATURE = '<ds:Signature Id="synthetic-signature"><ds:SignatureValue>SYNTHETIC-NOT-SIGNED</ds:SignatureValue></ds:Signature>';

function xmlText(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function money(amount: number, currency: string): string {
  return `currencyID="${currency}">${amount.toFixed(2)}`;
}

/** The NIT's number and its (failing) check digit, as DIAN writes them: `901492730` and `8`. */
function nitParts(printed: string): { id: string; dv: string } {
  const [id = '', dv = ''] = printed.replaceAll('.', '').split('-');
  return { id, dv };
}

function party(name: string, printedNit: string): string {
  const { id, dv } = nitParts(printedNit);
  const companyId = `<cbc:CompanyID ${DIAN_AGENCY} schemeID="${dv}" schemeName="31">${id}</cbc:CompanyID>`;
  return `<cac:Party>
      <cac:PartyName><cbc:Name>${xmlText(name)}</cbc:Name></cac:PartyName>
      <cac:PartyTaxScheme>
        <cbc:RegistrationName>${xmlText(name)}</cbc:RegistrationName>
        ${companyId}
        <cbc:TaxLevelCode listName="48">O-13</cbc:TaxLevelCode>
        <cac:TaxScheme><cbc:ID>01</cbc:ID><cbc:Name>IVA</cbc:Name></cac:TaxScheme>
      </cac:PartyTaxScheme>
      <cac:PartyLegalEntity><cbc:RegistrationName>${xmlText(name)}</cbc:RegistrationName>${companyId}</cac:PartyLegalEntity>
    </cac:Party>`;
}

/** A SHA-384 digest of the sample's own fields: shaped like a CUFE, but no real document's. */
export function syntheticCufe(sample: SampleInvoice, baseDate: string): string {
  const fields = [sample.invoice_number, offsetDate(baseDate, sample.issue_offset_days), printedTotalOf(sample).toFixed(2), sample.supplier_tax_id_printed, 'synthetic-sample'];
  return createHash('sha384').update(fields.join('|')).digest('hex');
}

/** The UBL 2.1 Invoice or CreditNote, as the AttachedDocument embeds it. */
export function ublDocumentXml(sample: DianSample, baseDate: string): string {
  const s = sample.xml_invoice ?? sample.invoice;
  const type = sample.document ?? 'Invoice';
  const credit = type === 'CreditNote';
  const issueDate = offsetDate(baseDate, s.issue_offset_days);
  const tax = taxOf(s);
  const subtotal = subtotalOf(s);
  const lines = s.lines.map((line, index) => {
    const total = lineTotalOf(line);
    return `  <cac:${type}Line>
    <cbc:ID>${String(index + 1)}</cbc:ID>
    <cbc:${credit ? 'Credited' : 'Invoiced'}Quantity unitCode="94">${line.quantity.toFixed(6)}</cbc:${credit ? 'Credited' : 'Invoiced'}Quantity>
    <cbc:LineExtensionAmount ${money(total, s.currency)}</cbc:LineExtensionAmount>
    <cac:TaxTotal>
      <cbc:TaxAmount ${money(total * s.tax_rate, s.currency)}</cbc:TaxAmount>
      <cac:TaxSubtotal><cbc:TaxableAmount ${money(total, s.currency)}</cbc:TaxableAmount><cbc:TaxAmount ${money(total * s.tax_rate, s.currency)}</cbc:TaxAmount><cac:TaxCategory><cbc:Percent>${(s.tax_rate * 100).toFixed(2)}</cbc:Percent><cac:TaxScheme><cbc:ID>01</cbc:ID><cbc:Name>IVA</cbc:Name></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>
    </cac:TaxTotal>
    <cac:Item><cbc:Description>${xmlText(line.description)}</cbc:Description></cac:Item>
    <cac:Price><cbc:PriceAmount ${money(line.unit_price, s.currency)}</cbc:PriceAmount><cbc:BaseQuantity unitCode="94">1.000000</cbc:BaseQuantity></cac:Price>
  </cac:${type}Line>`;
  });
  const dated = credit
    ? `<cbc:CreditNoteTypeCode>91</cbc:CreditNoteTypeCode>`
    : `<cbc:DueDate>${offsetDate(baseDate, s.due_offset_days)}</cbc:DueDate>
  <cbc:InvoiceTypeCode>01</cbc:InvoiceTypeCode>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<${type} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${type}-2" ${NS} xmlns:sts="dian:gov:co:facturaelectronica:Structures-2-1">
  <ext:UBLExtensions>
    <ext:UBLExtension><ext:ExtensionContent><sts:DianExtensions><sts:InvoiceSource><cbc:IdentificationCode>CO</cbc:IdentificationCode></sts:InvoiceSource><sts:SoftwareProvider><sts:ProviderID ${DIAN_AGENCY} schemeID="${nitParts(s.supplier_tax_id_printed).dv}" schemeName="31">${nitParts(s.supplier_tax_id_printed).id}</sts:ProviderID><sts:SoftwareID ${DIAN_AGENCY}>synthetic-software</sts:SoftwareID></sts:SoftwareProvider></sts:DianExtensions></ext:ExtensionContent></ext:UBLExtension>
    <ext:UBLExtension><ext:ExtensionContent>${SIGNATURE}</ext:ExtensionContent></ext:UBLExtension>
  </ext:UBLExtensions>
  <cbc:UBLVersionID>UBL 2.1</cbc:UBLVersionID>
  <cbc:CustomizationID>${credit ? '20' : '10'}</cbc:CustomizationID>
  <cbc:ProfileID>${credit ? 'DIAN 2.1: Nota Crédito de Factura Electrónica de Venta' : 'DIAN 2.1: Factura Electrónica de Venta'}</cbc:ProfileID>
  <cbc:ProfileExecutionID>2</cbc:ProfileExecutionID>
  <cbc:ID>${xmlText(s.invoice_number)}</cbc:ID>
  <cbc:UUID schemeID="2" schemeName="${credit ? 'CUDE-SHA384' : 'CUFE-SHA384'}">${syntheticCufe(s, baseDate)}</cbc:UUID>
  <cbc:IssueDate>${issueDate}</cbc:IssueDate>
  <cbc:IssueTime>10:00:00-05:00</cbc:IssueTime>
  ${dated}
  <cbc:Note>Synthetic sample: not a real e-invoice.</cbc:Note>
  <cbc:DocumentCurrencyCode listAgencyID="6" listID="ISO 4217 Alpha">${s.currency}</cbc:DocumentCurrencyCode>
  <cbc:LineCountNumeric>${String(s.lines.length)}</cbc:LineCountNumeric>
  <cac:AccountingSupplierParty>
    <cbc:AdditionalAccountID>1</cbc:AdditionalAccountID>
    ${party(s.supplier, s.supplier_tax_id_printed)}
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cbc:AdditionalAccountID>1</cbc:AdditionalAccountID>
    ${party(BUYER.name, BUYER.tax_id_printed)}
  </cac:AccountingCustomerParty>
  <cac:PaymentMeans><cbc:ID>2</cbc:ID><cbc:PaymentMeansCode>42</cbc:PaymentMeansCode></cac:PaymentMeans>
  <cac:TaxTotal>
    <cbc:TaxAmount ${money(tax, s.currency)}</cbc:TaxAmount>
    <cac:TaxSubtotal><cbc:TaxableAmount ${money(subtotal, s.currency)}</cbc:TaxableAmount><cbc:TaxAmount ${money(tax, s.currency)}</cbc:TaxAmount><cac:TaxCategory><cbc:Percent>${(s.tax_rate * 100).toFixed(2)}</cbc:Percent><cac:TaxScheme><cbc:ID>01</cbc:ID><cbc:Name>IVA</cbc:Name></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount ${money(subtotal, s.currency)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount ${money(subtotal, s.currency)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount ${money(printedTotalOf(s), s.currency)}</cbc:TaxInclusiveAmount>
    <cbc:AllowanceTotalAmount ${money(0, s.currency)}</cbc:AllowanceTotalAmount>
    <cbc:ChargeTotalAmount ${money(0, s.currency)}</cbc:ChargeTotalAmount>
    <cbc:PrepaidAmount ${money(0, s.currency)}</cbc:PrepaidAmount>
    <cbc:PayableAmount ${money(printedTotalOf(s), s.currency)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
${lines.join('\n')}
</${type}>`;
}

/** The AttachedDocument container: the UBL document as CDATA, and a synthetic DIAN ApplicationResponse. */
export function attachedDocumentXml(sample: DianSample, baseDate: string): string {
  const s = sample.xml_invoice ?? sample.invoice;
  const issueDate = offsetDate(baseDate, s.issue_offset_days);
  const cufe = syntheticCufe(s, baseDate);
  const scheme = sample.document === 'CreditNote' ? 'CUDE-SHA384' : 'CUFE-SHA384';
  const { id, dv } = nitParts(s.supplier_tax_id_printed);
  const buyer = nitParts(BUYER.tax_id_printed);
  const response = `<?xml version="1.0" encoding="UTF-8" standalone="no"?><ApplicationResponse xmlns="urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2" ${NS}><cbc:UBLVersionID>UBL 2.1</cbc:UBLVersionID><cbc:ID>synthetic-response</cbc:ID><cbc:IssueDate>${issueDate}</cbc:IssueDate><cac:DocumentResponse><cac:Response><cbc:ResponseCode>02</cbc:ResponseCode><cbc:Description>Synthetic sample: not validated by DIAN</cbc:Description></cac:Response><cac:DocumentReference><cbc:ID>${xmlText(s.invoice_number)}</cbc:ID><cbc:UUID schemeName="${scheme}">${cufe}</cbc:UUID></cac:DocumentReference></cac:DocumentResponse></ApplicationResponse>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<AttachedDocument xmlns="urn:oasis:names:specification:ubl:schema:xsd:AttachedDocument-2" ${NS}>
  <ext:UBLExtensions><ext:UBLExtension><ext:ExtensionContent>${SIGNATURE}</ext:ExtensionContent></ext:UBLExtension></ext:UBLExtensions>
  <cbc:UBLVersionID>UBL 2.1</cbc:UBLVersionID>
  <cbc:CustomizationID>Documentos adjuntos</cbc:CustomizationID>
  <cbc:ProfileID>Factura Electrónica de Venta</cbc:ProfileID>
  <cbc:ProfileExecutionID>2</cbc:ProfileExecutionID>
  <cbc:ID>AD${xmlText(s.invoice_number)}</cbc:ID>
  <cbc:IssueDate>${issueDate}</cbc:IssueDate>
  <cbc:IssueTime>10:05:00-05:00</cbc:IssueTime>
  <cbc:DocumentType>Contenedor de Factura Electrónica</cbc:DocumentType>
  <cbc:ParentDocumentID>${xmlText(s.invoice_number)}</cbc:ParentDocumentID>
  <cac:SenderParty><cac:PartyTaxScheme><cbc:RegistrationName>${xmlText(s.supplier)}</cbc:RegistrationName><cbc:CompanyID ${DIAN_AGENCY} schemeID="${dv}" schemeName="31">${id}</cbc:CompanyID><cbc:TaxLevelCode listName="48">O-13</cbc:TaxLevelCode><cac:TaxScheme><cbc:ID>01</cbc:ID><cbc:Name>IVA</cbc:Name></cac:TaxScheme></cac:PartyTaxScheme></cac:SenderParty>
  <cac:ReceiverParty><cac:PartyTaxScheme><cbc:RegistrationName>${xmlText(BUYER.name)}</cbc:RegistrationName><cbc:CompanyID ${DIAN_AGENCY} schemeID="${buyer.dv}" schemeName="31">${buyer.id}</cbc:CompanyID><cbc:TaxLevelCode listName="48">O-13</cbc:TaxLevelCode><cac:TaxScheme><cbc:ID>01</cbc:ID><cbc:Name>IVA</cbc:Name></cac:TaxScheme></cac:PartyTaxScheme></cac:ReceiverParty>
  <cac:Attachment>
    <cac:ExternalReference>
      <cbc:MimeCode>text/xml</cbc:MimeCode>
      <cbc:EncodingCode>UTF-8</cbc:EncodingCode>
      <cbc:Description><![CDATA[${ublDocumentXml(sample, baseDate)}]]></cbc:Description>
    </cac:ExternalReference>
  </cac:Attachment>
  <cac:ParentDocumentLineReference>
    <cbc:LineID>1</cbc:LineID>
    <cac:DocumentReference>
      <cbc:ID>${xmlText(s.invoice_number)}</cbc:ID>
      <cbc:UUID schemeName="${scheme}">${cufe}</cbc:UUID>
      <cbc:IssueDate>${issueDate}</cbc:IssueDate>
      <cbc:DocumentType>ApplicationResponse</cbc:DocumentType>
      <cac:Attachment><cac:ExternalReference><cbc:MimeCode>text/xml</cbc:MimeCode><cbc:EncodingCode>UTF-8</cbc:EncodingCode><cbc:Description><![CDATA[${response}]]></cbc:Description></cac:ExternalReference></cac:Attachment>
      <cac:ResultOfVerification><cbc:ValidatorID>Unidad Especial Dirección de Impuestos y Aduanas Nacionales</cbc:ValidatorID><cbc:ValidationResultCode>02</cbc:ValidationResultCode><cbc:ValidationDate>${issueDate}</cbc:ValidationDate><cbc:ValidationTime>10:05:00-05:00</cbc:ValidationTime></cac:ResultOfVerification>
    </cac:DocumentReference>
  </cac:ParentDocumentLineReference>
</AttachedDocument>
`;
}

/** The files the sample's ZIP holds, named as suppliers' software commonly names them: ad (container) and fv (printed copy) plus the NIT and number. */
export async function dianZipEntries(sample: DianSample, baseDate: string): Promise<ZipEntry[]> {
  const stem = `${nitParts(sample.invoice.supplier_tax_id_printed).id}${sample.invoice.invoice_number.replace(/[^A-Za-z0-9]/g, '')}`;
  const entries: ZipEntry[] = [];
  if (sample.document !== null) entries.push({ name: `ad0${stem}.xml`, data: new TextEncoder().encode(attachedDocumentXml(sample, baseDate)) });
  if (sample.pdf) entries.push({ name: `fv0${stem}.pdf`, data: await renderInvoicePdf(sample.invoice, baseDate) });
  if (sample.other) entries.push({ name: sample.other.name, data: new TextEncoder().encode(sample.other.text) });
  return entries;
}

export async function renderDianZip(sample: DianSample, baseDate: string): Promise<Uint8Array> {
  return writeZip(await dianZipEntries(sample, baseDate));
}

/** What the pipeline should record for each sample ZIP, in samples/expected.json's shape. */
export function dianExpectations(baseDate: string): SampleExpectation[] {
  return DIAN_SAMPLES.map((sample) => {
    const base: SampleExpectation = { file: sample.file, outcome: sample.expected.outcome };
    if (sample.expected.path !== undefined) base.path = sample.expected.path;
    if (sample.expected.review_reasons_include !== undefined) base.review_reasons_include = sample.expected.review_reasons_include;
    if (sample.expected.filed === undefined) return base;
    // The pipeline records what the XML says; a credit note carries no due date, so its XML has none to read.
    const read = sample.document === null ? sample.invoice : (sample.xml_invoice ?? sample.invoice);
    const invoice = { ...expectedInvoice(read, baseDate), ...(sample.document === 'CreditNote' ? { due_date: null } : {}) };
    const { name } = invoiceFileName({
      issue_date: invoice.issue_date, supplier: invoice.supplier, invoice_number: invoice.invoice_number,
      received_at: `${baseDate}T12:00:00Z`, event_id: 'unused', extension: sample.expected.filed,
    });
    return { ...base, invoice: sample.document === null ? invoice : { ...invoice, confidence: 1 }, drive_file_name: name };
  });
}
