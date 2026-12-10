import { crc32 } from 'node:zlib';
import { expect, test } from 'vitest';
import { readZip, writeZip } from '../../scripts/lib/zip.ts';

const text = (s: string) => new TextEncoder().encode(s);
const entries = [
  { name: 'ad0901492730.xml', data: text('<AttachedDocument/>') },
  { name: 'fv0901492730.pdf', data: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00, 0xff]) },
];

test('writes a ZIP that reads back to the same names and bytes', () =>
  expect(readZip(writeZip(entries))).toEqual(entries));

test('is deterministic: the same entries always give the same bytes', () =>
  expect(Buffer.from(writeZip(entries)).equals(Buffer.from(writeZip(entries)))).toBe(true));

test('starts with a local file header and ends with the end-of-central-directory record', () => {
  const zip = writeZip(entries);
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  expect(view.getUint32(0, true)).toBe(0x04034b50);
  expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50);
  expect(view.getUint16(zip.length - 12, true)).toBe(2);
});

test("stores each entry's CRC-32, which a reader checks", () => {
  const zip = writeZip([entries[0]!]);
  expect(new DataView(zip.buffer, zip.byteOffset).getUint32(14, true)).toBe(crc32(entries[0]!.data));
  const corrupted = Uint8Array.from(zip);
  const first = 30 + entries[0]!.name.length;
  corrupted[first] = (corrupted[first] ?? 0) ^ 0xff;
  expect(() => readZip(corrupted)).toThrow(/CRC/);
});

test('an empty ZIP is just the end record', () => {
  expect(writeZip([])).toHaveLength(22);
  expect(readZip(writeZip([]))).toEqual([]);
});
