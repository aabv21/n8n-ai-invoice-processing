import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import type { NormalizedInvoice } from '../../src/lib/invoice.ts';
import { compareScenario, expectedPathOf, loadExpectedSamples, parseSince, type ScenarioRow } from '../../scripts/check-scenarios.ts';
import { dianExpectations } from '../../scripts/lib/dian-samples.ts';
import { expectations, type SampleExpectation } from '../../scripts/lib/sample-invoices.ts';

const EXPECTED_1 = expectations('2026-10-30')[0]!;

function row(expected: SampleExpectation, overrides: Partial<NormalizedInvoice> = {}): ScenarioRow {
  return {
    file_name: expected.file,
    outcome: expected.outcome,
    extraction_path: expected.path ?? null,
    invoice: expected.invoice ? { ...expected.invoice, ...overrides } : null,
    review_reasons: expected.review_reasons_include ?? [],
    drive_file_name: expected.drive_file_name ?? null,
    duplicate_of_file: expected.duplicate_of ?? null,
  };
}

test('an exact match passes', () => expect(compareScenario(EXPECTED_1, row(EXPECTED_1)).result).toBe('PASS'));
test('supplier names compare without case, accents, or punctuation', () =>
  expect(compareScenario(EXPECTED_1, row(EXPECTED_1, { supplier: 'BOLSAMAR EMPAQUES SAS' })).result).toBe('PASS'));
test('a wrong amount fails with a detail', () => expect(compareScenario(EXPECTED_1, row(EXPECTED_1, { total: 2085000 })))
  .toEqual({ file: 'invoice-01-two-items.pdf', result: 'FAIL', details: ['total: expected 2082500, got 2085000'] }));
test('a wrong path fails', () => expect(compareScenario({ ...EXPECTED_1, path: 'vision' }, row(EXPECTED_1)).details)
  .toContain('path: expected vision, got text'));
test('review reasons must include the expected ones', () => {
  const exp5 = expectations('2026-10-30')[4]!;
  expect(compareScenario(exp5, { ...row(exp5), review_reasons: ['totals_mismatch', 'low_confidence'] }).result).toBe('PASS');
});
test('a duplicate names its original', () => expect(compareScenario(expectations('2026-10-30')[5]!,
  { file_name: 'invoice-06-copy-of-01.pdf', outcome: 'duplicate', extraction_path: null, invoice: null, review_reasons: [],
    drive_file_name: null, duplicate_of_file: 'invoice-01-two-items.pdf' }).result).toBe('PASS'));
test('a missing row fails', () => expect(compareScenario(EXPECTED_1, undefined).details).toEqual(['not processed']));

test('a well-formed --since passes validation', () => expect(parseSince('2026-10-30T15:00:00Z')).toBe('2026-10-30T15:00:00Z'));
test.each([
  '2026-10-31 10:00',
  'x; \\! ls',
  '2026-10-31T10:00:00',
  '2026-1-1T00:00:00Z',
])('an invalid --since %s is rejected before any psql call', (value) => expect(() => parseSince(value)).toThrow(/--since/));

// --since is only the query window's start and can differ from the samples' base_date, so the
// expectations must come from the committed file, not be recomputed from it.
test('loadExpectedSamples reads the expectations from the committed file, not from a passed-in date', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mgp-expected-'));
  try {
    const path = join(dir, 'expected.json');
    const payload = { base_date: '2020-01-01', samples: expectations('2020-01-01') };
    writeFileSync(path, JSON.stringify(payload));
    const loaded = loadExpectedSamples(path);
    expect(loaded).toEqual(payload.samples);
    // Nor recomputed from the file's base_date: it's the file's samples array, verbatim.
    expect(loaded).not.toEqual(expectations('2026-10-30'));
  } finally {
    rmSync(dir, { recursive: true });
  }
});

// samples/dian/ grades through the same compare: pnpm run scenarios -- --expected samples/dian/expected.json.
test('--expected names another expectations file; the default stays samples/expected.json', () => {
  expect(expectedPathOf(['--since', '2026-10-30T15:00:00Z'])).toBe('samples/expected.json');
  expect(expectedPathOf(['--since', '2026-10-30T15:00:00Z', '--expected', 'samples/dian/expected.json'])).toBe('samples/dian/expected.json');
  expect(() => expectedPathOf(['--expected'])).toThrow(/--expected/);
});
test('a DIAN invoice read from its XML passes on path dian_xml', () => {
  const dian = dianExpectations('2026-10-31')[0]!;
  expect(compareScenario(dian, row(dian)).result).toBe('PASS');
  expect(compareScenario(dian, { ...row(dian), extraction_path: 'text' }).details).toContain('path: expected dian_xml, got text');
});
test('an expectation with no Drive file name, such as a ZIP filed under its event id, does not compare it', () => {
  const noInvoice = dianExpectations('2026-10-31')[4]!;
  expect(noInvoice.drive_file_name).toBeUndefined();
  const actual: ScenarioRow = { file_name: noInvoice.file, outcome: 'review', extraction_path: 'none', invoice: null,
    review_reasons: ['no_invoice_in_zip'], drive_file_name: '2026-10-31_unknown-supplier_msg-x-attachment-0.zip', duplicate_of_file: null };
  expect(compareScenario(noInvoice, actual).result).toBe('PASS');
});
