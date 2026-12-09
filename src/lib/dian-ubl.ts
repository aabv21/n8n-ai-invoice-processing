// Reads a DIAN electronic invoice: the AttachedDocument container a supplier emails in its ZIP, and
// the UBL 2.1 Invoice, CreditNote or DebitNote it embeds as text (usually CDATA) in
// cac:Attachment/cac:ExternalReference/cbc:Description. A bare Invoice, CreditNote or DebitNote is
// read too. The fields come out in the extraction schema's raw shape, so the same normalization and
// checks run on them as on a model reply. Pure: no I/O, no clock.
import { childrenNamed, descend, parseXml, textAt, XmlError, type XmlElement } from './xml-reader.ts';
import { roundTo } from './util.ts';

export type DianDocumentType = 'Invoice' | 'CreditNote' | 'DebitNote';

export interface DianLine {
  description: string | null;
  quantity: number | null;
  unit_price: number | null;
  line_total: number | null;
}

/** The document's fields as a model reply would carry them; normalizeInvoice cleans them up. */
export interface DianFields {
  supplier: string | null;
  /** The NIT with its check digit, `900373115-4`, or another ID type's number alone. */
  supplier_tax_id: string | null;
  invoice_number: string | null;
  issue_date: string | null;
  due_date: string | null;
  currency: string | null;
  /** The lines' sum before tax (LineExtensionAmount). */
  subtotal: number | null;
  /** Every document-level TaxTotal summed; withholdings and line taxes are left out. */
  tax: number | null;
  /** What the buyer pays (PayableAmount). */
  total: number | null;
  line_items: DianLine[];
  /** Read exactly from the document's own fields: not a model's self-rating, and not proof that the document is genuine. */
  confidence: 1;
}

export interface DianDocument {
  type: DianDocumentType;
  /** An invoice's CUFE, a lowercase SHA-384 hex digest; null for a note (its code is a CUDE) or when absent or malformed. */
  cufe: string | null;
  buyer_tax_id: string | null;
  fields: DianFields;
}

export type DianReadFailure = 'malformed_xml' | 'no_embedded_document' | 'malformed_embedded_xml' | 'not_an_invoice';

export type DianRead = { ok: true; document: DianDocument } | { ok: false; why: DianReadFailure; detail: string };

const DOCUMENT_TYPES: readonly DianDocumentType[] = ['Invoice', 'CreditNote', 'DebitNote'];

/** Each type's line element, its quantity element, and its monetary total. */
const LAYOUT: Record<DianDocumentType, { line: string; quantity: string; totals: string }> = {
  Invoice: { line: 'InvoiceLine', quantity: 'InvoicedQuantity', totals: 'LegalMonetaryTotal' },
  CreditNote: { line: 'CreditNoteLine', quantity: 'CreditedQuantity', totals: 'LegalMonetaryTotal' },
  DebitNote: { line: 'DebitNoteLine', quantity: 'DebitedQuantity', totals: 'RequestedMonetaryTotal' },
};

const DIGITS_RE = /^\d{1,20}$/;
const SHA384_HEX_RE = /^[0-9a-f]{96}$/;
/** DIAN's identification type 31 is a NIT, whose check digit travels in schemeID. */
const NIT_SCHEME = '31';
const CHECK_DIGIT_RE = /^\d$/;

function isDocumentType(name: string): name is DianDocumentType {
  return (DOCUMENT_TYPES as readonly string[]).includes(name);
}

/** A plain decimal such as `1392000.00` or `-10`; anything else, a thousands separator included, is null. */
function amount(text: string | null): number | null {
  if (text === null) return null;
  const [whole = '', fraction, extra] = (text.startsWith('-') ? text.slice(1) : text).split('.');
  const plain = extra === undefined && DIGITS_RE.test(whole) && (fraction === undefined || (fraction.length <= 10 && DIGITS_RE.test(fraction)));
  return plain ? Number(text) : null;
}

/** A party's tax ID: the NIT with its check digit when the scheme says NIT, else the number as written. */
function taxIdOf(party: XmlElement | undefined): string | null {
  if (!party) return null;
  const element = descend(party, 'PartyTaxScheme', 'CompanyID') ?? descend(party, 'PartyLegalEntity', 'CompanyID');
  const id = element?.text.trim() ?? '';
  if (!element || id === '') return null;
  const checkDigit = element.attributes.get('schemeID') ?? '';
  return element.attributes.get('schemeName') === NIT_SCHEME && CHECK_DIGIT_RE.test(checkDigit) ? `${id}-${checkDigit}` : id;
}

function nameOf(party: XmlElement | undefined): string | null {
  if (!party) return null;
  return textAt(party, 'PartyTaxScheme', 'RegistrationName') ?? textAt(party, 'PartyLegalEntity', 'RegistrationName') ?? textAt(party, 'PartyName', 'Name');
}

/** The sum of every document-level TaxTotal's TaxAmount: 0 when there is none, null when one isn't a number. */
function taxOf(document: XmlElement): number | null {
  let sum = 0;
  for (const total of childrenNamed(document, 'TaxTotal')) {
    const value = amount(textAt(total, 'TaxAmount'));
    if (value === null) return null;
    sum += value;
  }
  return roundTo(sum, 2);
}

function cufeOf(uuid: XmlElement | undefined): string | null {
  if (!uuid || !(uuid.attributes.get('schemeName') ?? '').toUpperCase().startsWith('CUFE')) return null;
  const value = uuid.text.trim().toLowerCase();
  return SHA384_HEX_RE.test(value) ? value : null;
}

function mapDocument(document: XmlElement, type: DianDocumentType, container: XmlElement | undefined): DianDocument {
  // eslint-disable-next-line security/detect-object-injection -- type is one of LAYOUT's own three keys, checked by isDocumentType
  const layout = LAYOUT[type];
  const totals = descend(document, layout.totals);
  const supplier = descend(document, 'AccountingSupplierParty', 'Party');
  const containerCufe = container ? cufeOf(descend(container, 'ParentDocumentLineReference', 'DocumentReference', 'UUID')) : null;
  return {
    type,
    cufe: type === 'Invoice' ? (cufeOf(descend(document, 'UUID')) ?? containerCufe) : null,
    buyer_tax_id: taxIdOf(descend(document, 'AccountingCustomerParty', 'Party')),
    fields: {
      supplier: nameOf(supplier),
      supplier_tax_id: taxIdOf(supplier),
      invoice_number: textAt(document, 'ID'),
      issue_date: textAt(document, 'IssueDate'),
      due_date: textAt(document, 'DueDate') ?? textAt(document, 'PaymentMeans', 'PaymentDueDate'),
      currency: textAt(document, 'DocumentCurrencyCode'),
      subtotal: totals ? amount(textAt(totals, 'LineExtensionAmount')) : null,
      tax: taxOf(document),
      total: totals ? amount(textAt(totals, 'PayableAmount')) : null,
      // NOTE: PriceAmount is taken as the unit price whatever BaseQuantity says; only line totals
      // are checked against the subtotal, so a price quoted per pack of BaseQuantity units stays as
      // printed. Upgrade: divide by BaseQuantity once a real supplier's XML shows that layout.
      line_items: childrenNamed(document, layout.line).map((line) => ({
        description: textAt(line, 'Item', 'Description') ?? textAt(line, 'Item', 'Name'),
        quantity: amount(textAt(line, layout.quantity)),
        unit_price: amount(textAt(line, 'Price', 'PriceAmount')),
        line_total: amount(textAt(line, 'LineExtensionAmount')),
      })),
      confidence: 1,
    },
  };
}

function parse(xml: string): { ok: true; root: XmlElement } | { ok: false; detail: string } {
  try {
    return { ok: true, root: parseXml(xml) };
  } catch (err) {
    if (err instanceof XmlError) return { ok: false, detail: err.message };
    throw err;
  }
}

/** Reads `xml` as an AttachedDocument (or a bare UBL document) and maps the invoice inside. */
export function readDianXml(xml: string): DianRead {
  const outer = parse(xml);
  if (!outer.ok) return { ok: false, why: 'malformed_xml', detail: outer.detail };
  if (isDocumentType(outer.root.name)) return { ok: true, document: mapDocument(outer.root, outer.root.name, undefined) };
  if (outer.root.name !== 'AttachedDocument') return { ok: false, why: 'not_an_invoice', detail: `root element is ${outer.root.name}` };

  const embedded = textAt(outer.root, 'Attachment', 'ExternalReference', 'Description');
  if (embedded === null) return { ok: false, why: 'no_embedded_document', detail: 'no cac:Attachment/cac:ExternalReference/cbc:Description' };
  const inner = parse(embedded);
  if (!inner.ok) return { ok: false, why: 'malformed_embedded_xml', detail: inner.detail };
  if (!isDocumentType(inner.root.name)) return { ok: false, why: 'not_an_invoice', detail: `embedded document is ${inner.root.name}` };
  return { ok: true, document: mapDocument(inner.root, inner.root.name, outer.root) };
}
