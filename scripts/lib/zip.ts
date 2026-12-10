// A minimal ZIP writer and reader for the synthetic DIAN samples. Entries are stored, not deflated,
// and every timestamp is the same fixed moment, so the same entries always give the same bytes,
// whatever zlib build the machine has. The reader takes only what the writer makes: stored
// entries, no ZIP64, no encryption.
import { crc32 } from 'node:zlib';

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const VERSION = 20;
const STORED = 0;
/** 2026-01-01 00:00:00 in MS-DOS date and time fields. */
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
const DOS_TIME = 0;

function header(size: number, write: (view: DataView) => void): Uint8Array {
  const bytes = new Uint8Array(size);
  write(new DataView(bytes.buffer));
  return bytes;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function writeZip(entries: readonly ZipEntry[]): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = new TextEncoder().encode(entry.name);
    const crc = crc32(entry.data);
    const local = header(30, (v) => {
      v.setUint32(0, LOCAL_HEADER, true);
      v.setUint16(4, VERSION, true);
      v.setUint16(8, STORED, true);
      v.setUint16(10, DOS_TIME, true);
      v.setUint16(12, DOS_DATE, true);
      v.setUint32(14, crc, true);
      v.setUint32(18, entry.data.length, true);
      v.setUint32(22, entry.data.length, true);
      v.setUint16(26, name.length, true);
    });
    centrals.push(header(46, (v) => {
      v.setUint32(0, CENTRAL_HEADER, true);
      v.setUint16(4, VERSION, true);
      v.setUint16(6, VERSION, true);
      v.setUint16(10, STORED, true);
      v.setUint16(12, DOS_TIME, true);
      v.setUint16(14, DOS_DATE, true);
      v.setUint32(16, crc, true);
      v.setUint32(20, entry.data.length, true);
      v.setUint32(24, entry.data.length, true);
      v.setUint16(28, name.length, true);
      v.setUint32(42, offset, true);
    }), name);
    locals.push(local, name, entry.data);
    offset += local.length + name.length + entry.data.length;
  }
  const central = concat(centrals);
  const end = header(22, (v) => {
    v.setUint32(0, END_OF_CENTRAL_DIRECTORY, true);
    v.setUint16(8, entries.length, true);
    v.setUint16(10, entries.length, true);
    v.setUint32(12, central.length, true);
    v.setUint32(16, offset, true);
  });
  return concat([...locals, central, end]);
}

/** The entries of a ZIP that `writeZip` made, in order; throws on anything else or a CRC mismatch. */
export function readZip(zip: Uint8Array): ZipEntry[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const end = zip.length - 22;
  if (end < 0 || view.getUint32(end, true) !== END_OF_CENTRAL_DIRECTORY) throw new Error('not a ZIP: no end-of-central-directory record at the end');
  const count = view.getUint16(end + 10, true);
  let cursor = view.getUint32(end + 16, true);
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (view.getUint32(cursor, true) !== CENTRAL_HEADER) throw new Error(`entry ${String(i)}: bad central directory header`);
    if (view.getUint16(cursor + 10, true) !== STORED) throw new Error(`entry ${String(i)}: only stored entries are read`);
    const crc = view.getUint32(cursor + 16, true);
    const size = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const local = view.getUint32(cursor + 42, true);
    const name = new TextDecoder().decode(zip.subarray(cursor + 46, cursor + 46 + nameLength));
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = zip.slice(start, start + size);
    if (crc32(data) !== crc) throw new Error(`${name}: CRC-32 mismatch`);
    entries.push({ name, data });
    cursor += 46 + nameLength + view.getUint16(cursor + 30, true) + view.getUint16(cursor + 32, true);
  }
  return entries;
}
