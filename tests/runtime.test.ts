import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const compose = readFileSync('compose.yaml', 'utf8');
const envExample = readFileSync('.env.example', 'utf8');
const config: unknown = JSON.parse(readFileSync('config/config.example.json', 'utf8'));
const service = (name: string): string =>
  compose.split(/^ {2}(?=[a-z][\w-]*:$)/m).find((block) => block.startsWith(`${name}:`)) ?? '';

test('every variable compose reads is in .env.example', () => {
  const used = [...compose.matchAll(/\$\{([A-Z0-9_]+)/g)].map((m) => m[1]);
  const declared = new Set([...envExample.matchAll(/^([A-Z0-9_]+)=/gm)].map((m) => m[1]));
  expect(used.filter((name) => !declared.has(name))).toEqual([]);
});
test('images are pinned', () => {
  // Patches on the 2.45 line arrive through Dependabot; a minor or major move is a deliberate change.
  expect(service('n8n')).toMatch(/image: n8nio\/n8n:2\.45\.\d+@sha256:[0-9a-f]{64}/);
  expect(service('postgres')).toContain('image: postgres:17-alpine');
});
test('n8n never sees the Postgres superuser', () => {
  expect(service('n8n')).toContain('DB_POSTGRESDB_USER: ${N8N_DB_USER}');
  expect(service('n8n')).not.toMatch(/POSTGRES_(USER|PASSWORD)/);
});
test('n8n reads config read-only and has no tunnel', () => {
  expect(service('n8n')).toContain('./config:/files/config:ro');
  expect(service('n8n')).toContain('127.0.0.1:5678:5678');
  expect(compose).not.toMatch(/ngrok/);
});
// A DIAN e-invoice email is at most 2 MB, so n8n's 2 GiB and 5,000-entry defaults would let one
// crafted ZIP take gigabytes; the queue-mode worker extends this service, so it inherits both.
test("n8n's ZIP limits are set far below its defaults", () => {
  expect(service('n8n')).toContain('N8N_COMPRESSION_NODE_MAX_DECOMPRESSED_SIZE_BYTES: "52428800"');
  expect(service('n8n')).toContain('N8N_COMPRESSION_NODE_MAX_ZIP_ENTRIES: "100"');
  expect(readFileSync('compose.queue.yaml', 'utf8')).toMatch(/n8n-worker:\n {4}extends:\n {6}file: compose\.yaml\n {6}service: n8n/);
});
test('the test database is local and opt-in', () => {
  expect(service('testdb')).toContain('profiles: [test]');
  expect(service('testdb')).toContain('127.0.0.1:55432:5432');
});
test('config example carries the spec values', () => expect(config).toEqual({
  team_email: 'REPLACE_ME',
  team_locale: 'en',
  gmail: { label_ids: { processed: 'REPLACE_ME', review: 'REPLACE_ME', duplicate: 'REPLACE_ME' } },
  google: { drive_root_folder_id: 'REPLACE_ME', spreadsheet_id: 'REPLACE_ME', invoices_tab: 'Invoices', items_tab: 'Items' },
  ai: { default_model: 'claude-haiku-5-5', retry_model: 'claude-sonnet-5-5', effort: 'low', retry_effort: 'medium', daily_budget_usd: 2 },
  extraction: { min_text_chars_per_page: 100, max_pages: 20, max_text_chars: 60000 },
  validation: { totals_tolerance: 1, min_confidence: 0.8, buyer_tax_id: '901.555.210-1' },
}));
