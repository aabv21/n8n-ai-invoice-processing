// Sorts one attachment into the kind the pipeline reads: a PDF, a ZIP (a DIAN e-invoice comes as a
// ZIP), or other, which intake-email records and the daily summary lists instead of reading. A PDF
// is one typed application/pdf or named .pdf; a ZIP is one typed as a ZIP or named .zip. Gmail can
// deliver either as application/octet-stream: a PDF is then relabeled application/pdf, so Drive
// stores it as a PDF, and a ZIP application/zip. Every ZIP also gets fileExtension zip, the only
// thing the Compression node checks before it unzips. Any other type passes through as it is, so a
// non-PDF named .pdf keeps its type and fails Extract text as unreadable_pdf. Only the MIME type and
// extension change: the binary's data reference, name, and size, and every other binary on the
// item, pass through as they are. Pure: no I/O, no clock. Runs once for each item.

const PDF = 'application/pdf';
const ZIP = 'application/zip';
const GENERIC = 'application/octet-stream';
const ZIP_TYPES = new Set([ZIP, 'application/x-zip-compressed', 'application/x-zip']);

export type AttachmentKind = 'pdf' | 'zip' | 'other';

interface BinaryEntry {
  mimeType: string;
  fileName?: string;
  fileExtension?: string;
  [key: string]: unknown;
}

export interface AttachmentItem {
  json: { binary_key: string; mime_type: string; [key: string]: unknown };
  binary: Record<string, BinaryEntry>;
}

function kindOf(entry: BinaryEntry): AttachmentKind {
  const name = (entry.fileName ?? '').toLowerCase();
  if (entry.mimeType === PDF || name.endsWith('.pdf')) return 'pdf';
  if (ZIP_TYPES.has(entry.mimeType) || name.endsWith('.zip')) return 'zip';
  return 'other';
}

export function run(item: AttachmentItem): AttachmentItem {
  const key = item.json.binary_key;
  const entry = Object.hasOwn(item.binary, key)
    // eslint-disable-next-line security/detect-object-injection -- key is the item's own binary key, set by Describe attachment and checked with hasOwn
    ? item.binary[key]
    : undefined;
  if (!entry) throw new Error(`Classify attachment: binary ${key} is missing`);

  const kind = kindOf(entry);
  if (kind === 'other') return { ...item, json: { ...item.json, kind } };

  const mimeType = entry.mimeType !== GENERIC ? entry.mimeType : kind === 'pdf' ? PDF : ZIP;
  const relabeled: BinaryEntry = kind === 'zip' ? { ...entry, mimeType, fileExtension: 'zip' } : { ...entry, mimeType };
  return {
    json: { ...item.json, mime_type: mimeType, kind },
    binary: { ...item.binary, [key]: relabeled },
  };
}
