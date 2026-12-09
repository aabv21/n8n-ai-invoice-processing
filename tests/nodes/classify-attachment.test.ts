import { describe, expect, test } from 'vitest';
import { nodeOf, workflowFile } from '../helpers/workflow-file.ts';
import { runGeneratedItem } from '../helpers/run-generated.ts';
import { run, type AttachmentItem } from '../../src/nodes/classify-attachment.ts';

// Each case runs on the TypeScript source and on the jsCode generated into intake-email, so the
// per-item wrapper is covered too.
const generated = () => String(nodeOf(workflowFile('intake-email.json'), 'Classify attachment').parameters.jsCode);
const variants: [string, (item: AttachmentItem) => unknown][] = [
  ['source', run],
  ['generated', (item) => runGeneratedItem(generated(), item)],
];

const item = (fileName: string, mimeType: string, fileExtension = fileName.split('.').at(-1) ?? ''): AttachmentItem => ({
  json: { event_id: 'm1:attachment_0', binary_key: 'attachment_0', file_name: fileName, mime_type: mimeType },
  binary: {
    attachment_0: { id: 'filesystem-v2:workflows/1/executions/2/binary_data/abc', fileName, fileSize: '43 kB', fileExtension, mimeType },
  },
});

describe.each(variants)('Classify attachment (%s)', (_label, classify) => {
  test('relabels an octet-stream PDF as application/pdf and keeps its data reference', () => {
    const out = classify(item('invoice.pdf', 'application/octet-stream')) as AttachmentItem;
    expect(out.json).toEqual({ ...item('invoice.pdf', 'application/octet-stream').json, mime_type: 'application/pdf', kind: 'pdf' });
    expect(out.binary.attachment_0).toEqual({ ...item('invoice.pdf', 'application/octet-stream').binary.attachment_0, mimeType: 'application/pdf' });
  });
  test('a PDF already typed application/pdf is only marked pdf', () => {
    const out = classify(item('Factura.PDF', 'application/pdf')) as AttachmentItem;
    expect(out).toEqual({ ...item('Factura.PDF', 'application/pdf'), json: { ...item('Factura.PDF', 'application/pdf').json, kind: 'pdf' } });
  });
  test.each(['text/html', 'image/png'])('a %s attachment named .pdf keeps its own type, so extraction finds it unreadable', (mimeType) => {
    const out = classify(item('invoice.pdf', mimeType)) as AttachmentItem;
    expect(out.json).toMatchObject({ kind: 'pdf', mime_type: mimeType });
    expect(out.binary.attachment_0!.mimeType).toBe(mimeType);
  });
  // The Compression node unzips a binary only when its fileExtension is zip, so every ZIP gets one.
  test.each([
    ['an octet-stream ZIP', 'fv0901492730.zip', 'application/octet-stream', 'bin', 'application/zip'],
    ['a ZIP typed application/zip', 'fv0901492730.ZIP', 'application/zip', 'zip', 'application/zip'],
    ['a ZIP Windows types application/x-zip-compressed', 'factura.zip', 'application/x-zip-compressed', 'zip', 'application/x-zip-compressed'],
    ['a ZIP typed application/zip with no .zip name', 'factura', 'application/zip', '', 'application/zip'],
  ])('%s is marked zip, with fileExtension zip', (_case, fileName, mimeType, fileExtension, relabeled) => {
    const out = classify(item(fileName, mimeType, fileExtension)) as AttachmentItem;
    expect(out.json).toMatchObject({ kind: 'zip', mime_type: relabeled });
    expect(out.binary.attachment_0).toEqual({ ...item(fileName, mimeType, fileExtension).binary.attachment_0, mimeType: relabeled, fileExtension: 'zip' });
  });
  test.each([
    ['image001.png', 'image/png'],
    ['factura.xml', 'application/xml'],
    ['notes.txt', 'application/octet-stream'],
  ])('%s is marked other and passes through untouched', (fileName, mimeType) => {
    const out = classify(item(fileName, mimeType)) as AttachmentItem;
    expect(out).toEqual({ ...item(fileName, mimeType), json: { ...item(fileName, mimeType).json, kind: 'other' } });
  });
  test("leaves the item's other binaries untouched", () => {
    const withOther = item('invoice.pdf', 'application/octet-stream');
    withOther.binary.attachment_1 = { id: 'other', fileName: 'notes.txt', mimeType: 'text/plain' };
    expect((classify(withOther) as AttachmentItem).binary.attachment_1).toEqual({ id: 'other', fileName: 'notes.txt', mimeType: 'text/plain' });
  });
  test('a missing binary fails loudly', () => {
    const missing = item('invoice.pdf', 'application/pdf');
    missing.json.binary_key = 'attachment_9';
    expect(() => classify(missing)).toThrow('Classify attachment: binary attachment_9 is missing');
  });
});
