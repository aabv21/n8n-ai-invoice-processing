// Finds the files a supplier's ZIP holds once Unzip has opened it: the first XML (a DIAN
// AttachedDocument, if the ZIP is an e-invoice) and the first PDF (its printed copy). binary_key
// then points at the file to file in Drive: the PDF, else the XML, else it keeps the ZIP's own key,
// so a ZIP with neither can still be filed whole. Reads only each binary's name and MIME type, never
// its content. Pure: no I/O, no clock. Runs once for each item.
// NOTE: only the first XML and the first PDF are read; a ZIP holding several invoices files the
// first. Upgrade: read every XML, and split a multi-invoice ZIP into one event per invoice.

const XML_TYPES = new Set(['application/xml', 'text/xml']);
const PDF = 'application/pdf';

interface BinaryEntry {
  mimeType: string;
  fileName?: string;
  [key: string]: unknown;
}

export interface UnzippedItem {
  json: { binary_key: string; [key: string]: unknown };
  binary: Record<string, BinaryEntry>;
}

function firstKey(binary: Record<string, BinaryEntry>, matches: (name: string, mimeType: string) => boolean): string {
  const found = Object.entries(binary).find(([, entry]) => matches((entry.fileName ?? '').toLowerCase(), entry.mimeType));
  return found ? found[0] : '';
}

export function run(item: UnzippedItem): UnzippedItem {
  const xmlKey = firstKey(item.binary, (name, mimeType) => name.endsWith('.xml') || XML_TYPES.has(mimeType));
  const pdfKey = firstKey(item.binary, (name, mimeType) => name.endsWith('.pdf') || mimeType === PDF);
  const binaryKey = pdfKey !== '' ? pdfKey : xmlKey !== '' ? xmlKey : item.json.binary_key;
  return { json: { ...item.json, binary_key: binaryKey, xml_key: xmlKey, pdf_key: pdfKey }, binary: item.binary };
}
