import { describe, expect, test } from 'vitest';
import { nodeOf, workflowFile } from '../helpers/workflow-file.ts';
import { runGeneratedItem } from '../helpers/run-generated.ts';
import { run, type UnzippedItem } from '../../src/nodes/find-dian-files.ts';

// Each case runs on the TypeScript source and on the jsCode generated into process-invoice.
const generated = () => String(nodeOf(workflowFile('process-invoice.json'), 'Find DIAN files').parameters.jsCode);
const variants: [string, (item: UnzippedItem) => unknown][] = [
  ['source', run],
  ['generated', (item) => runGeneratedItem(generated(), item)],
];

const file = (fileName: string, mimeType: string) => ({ id: `filesystem-v2:${fileName}`, fileName, mimeType, fileSize: '12 kB' });
const unzipped = (binary: UnzippedItem['binary']): UnzippedItem => ({
  json: { event_id: 'm7:attachment_0', binary_key: 'attachment_0', file_name: 'fv0901492730.zip', kind: 'zip' },
  binary,
});

describe.each(variants)('Find DIAN files (%s)', (_label, find) => {
  test('points binary_key at the PDF, and names the XML and the PDF', () => {
    const item = unzipped({ file_0: file('ad0901492730.xml', 'application/xml'), file_1: file('fv0901492730.pdf', 'application/pdf') });
    expect(find(item)).toEqual({ json: { ...item.json, binary_key: 'file_1', xml_key: 'file_0', pdf_key: 'file_1' }, binary: item.binary });
  });
  test('with no PDF, binary_key points at the XML', () => {
    const item = unzipped({ file_0: file('AD0901492730.XML', 'text/xml') });
    expect(find(item)).toMatchObject({ json: { binary_key: 'file_0', xml_key: 'file_0', pdf_key: '' } });
  });
  test('with no XML, binary_key points at the PDF', () =>
    expect(find(unzipped({ file_0: file('readme.txt', 'text/plain'), file_1: file('factura.pdf', 'application/octet-stream') })))
      .toMatchObject({ json: { binary_key: 'file_1', xml_key: '', pdf_key: 'file_1' } }));
  test('the first XML and the first PDF win', () =>
    expect(find(unzipped({ file_0: file('a.pdf', 'application/pdf'), file_1: file('b.xml', 'application/xml'), file_2: file('c.xml', 'application/xml'), file_3: file('d.pdf', 'application/pdf') })))
      .toMatchObject({ json: { binary_key: 'file_0', xml_key: 'file_1', pdf_key: 'file_0' } }));
  test('with neither, binary_key keeps the ZIP and both keys are empty', () =>
    expect(find(unzipped({ file_0: file('notes.txt', 'text/plain'), file_1: file('anexos.zip', 'application/zip') })))
      .toMatchObject({ json: { binary_key: 'attachment_0', xml_key: '', pdf_key: '' } }));
  test('an empty ZIP has neither', () =>
    expect(find(unzipped({}))).toMatchObject({ json: { binary_key: 'attachment_0', xml_key: '', pdf_key: '' } }));
});
