export interface WorkflowEntry {
  id: string;
  name: string;
  file: string;
  /** This workflow's live webhook path, when its trigger is a plain webhook — used to confirm a publish actually took effect. */
  webhookPath?: string;
  /** Credential IDs `pnpm run setup` waits for before publishing, beyond those its trigger node names: a schedule trigger has none, yet every run would fail without them. */
  holdUntil?: readonly string[];
}

export interface CredentialEntry {
  id: string;
  name: string;
  type: string;
  env: readonly string[];
  data: (env: Readonly<Record<string, string>>) => Record<string, unknown>;
}

export interface CodeNodeEntry {
  file: string;
  node: string;
  source: string;
  why: string;
  /** The node runs once for each item (`runOnceForEachItem`), and `run()` takes and returns the whole item, binary included. */
  perItem?: true;
}

export interface TextParamEntry {
  file: string;
  node: string;
  parameter: string;
  source: string;
}

export type BuildEntry = CodeNodeEntry | TextParamEntry;

export const ERROR_WORKFLOW_ID = 'mgpErrorHandler1';
export const CONFIG_LOADER_ID = 'mgpLoadConfig001';

/** `env[key]` widened past `noUncheckedIndexedAccess`; callers only reach here once the key is known to be set. */
// eslint-disable-next-line security/detect-object-injection -- key is always one of this entry's own fixed `env` names
const readEnv = (env: Readonly<Record<string, string>>, key: string): string => env[key] ?? '';

export const WORKFLOWS: readonly WorkflowEntry[] = [
  { id: CONFIG_LOADER_ID, name: 'Load config', file: 'load-config.json' },
  { id: ERROR_WORKFLOW_ID, name: 'Error handler', file: 'error-handler.json' },
  { id: 'mgpEnsureFolder1', name: 'Ensure folder', file: 'ensure-folder.json' },
  { id: 'mgpDevHarness001', name: 'Dev harness', file: 'dev-harness.json', webhookPath: 'dev' },
  { id: 'mgpExtractInv001', name: 'Extract invoice', file: 'extract-invoice.json' },
  { id: 'mgpProcessInv001', name: 'Process invoice', file: 'process-invoice.json' },
  { id: 'mgpGmailEntry001', name: 'Gmail entry', file: 'gmail-entry.json' },
  { id: 'mgpIntakeEmail01', name: 'Intake email', file: 'intake-email.json' },
  { id: 'mgpDailySummary1', name: 'Daily summary', file: 'daily-summary.json' },
  { id: 'mgpApproveOne001', name: 'Approve invoice', file: 'approve-invoice.json' },
  { id: 'mgpApproveInvs01', name: 'Approve invoices', file: 'approve-invoices.json', holdUntil: ['mgpCredGSheets01'] },
];

export const CREDENTIALS: readonly CredentialEntry[] = [
  {
    // Every Postgres node connects as app_runtime: DML on the tables it touches, no DDL, and no
    // access to the n8n database (docs/database.md). No node issues DDL, so none needs the owner.
    id: 'mgpCredAppDb0001',
    name: 'App DB',
    type: 'postgres',
    env: ['APP_RUNTIME_DB_USER', 'APP_RUNTIME_DB_PASSWORD'],
    data: (env) => ({
      host: 'postgres',
      port: 5432,
      database: 'app',
      user: readEnv(env, 'APP_RUNTIME_DB_USER'),
      password: readEnv(env, 'APP_RUNTIME_DB_PASSWORD'),
      ssl: 'disable',
    }),
  },
  {
    id: 'mgpCredAnthropic',
    name: 'Anthropic',
    type: 'anthropicApi',
    env: ['ANTHROPIC_API_KEY'],
    data: (env) => ({ apiKey: readEnv(env, 'ANTHROPIC_API_KEY'), url: 'https://api.anthropic.com', header: false }),
  },
  {
    id: 'mgpCredGmail0001',
    name: 'Gmail',
    type: 'gmailOAuth2',
    env: ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'],
    data: (env) => ({ clientId: readEnv(env, 'GOOGLE_OAUTH_CLIENT_ID'), clientSecret: readEnv(env, 'GOOGLE_OAUTH_CLIENT_SECRET') }),
  },
  {
    id: 'mgpCredGDrive001',
    name: 'Google Drive',
    type: 'googleDriveOAuth2Api',
    env: ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'],
    data: (env) => ({ clientId: readEnv(env, 'GOOGLE_OAUTH_CLIENT_ID'), clientSecret: readEnv(env, 'GOOGLE_OAUTH_CLIENT_SECRET') }),
  },
  {
    id: 'mgpCredGSheets01',
    name: 'Google Sheets',
    type: 'googleSheetsOAuth2Api',
    env: ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'],
    data: (env) => ({ clientId: readEnv(env, 'GOOGLE_OAUTH_CLIENT_ID'), clientSecret: readEnv(env, 'GOOGLE_OAUTH_CLIENT_SECRET') }),
  },
  {
    // Localhost only (no tunnel); unpublish this workflow before production use.
    id: 'mgpCredDevToken1',
    name: 'Dev harness token',
    type: 'httpHeaderAuth',
    env: ['DEV_HARNESS_TOKEN'],
    data: (env) => ({ name: 'X-Dev-Token', value: readEnv(env, 'DEV_HARNESS_TOKEN') }),
  },
];

export const CODE_NODES: readonly CodeNodeEntry[] = [
  {
    file: 'extract-invoice.json',
    node: 'Build PDF request',
    source: 'src/nodes/build-pdf-request.ts',
    why: 'builds a Messages API body with a PDF document block and structured output, which no native node sends',
  },
  {
    file: 'extract-invoice.json',
    node: 'Check invoice',
    source: 'src/nodes/check-invoice.ts',
    why: 'parses the model reply and applies ordered invoice rules that must yield one verdict',
  },
  {
    file: 'process-invoice.json',
    node: 'Prepare record',
    source: 'src/nodes/prepare-record.ts',
    why: 'turns every extraction outcome into one record and builds the Drive file name',
  },
  {
    file: 'intake-email.json',
    node: 'Check config',
    source: 'src/nodes/check-config.ts',
    why: 'validates the loaded config so a bad value fails loudly instead of silently disabling a check',
  },
  {
    file: 'approve-invoices.json',
    node: 'Check config',
    source: 'src/nodes/check-config.ts',
    why: 'validates the loaded config so a bad value fails loudly instead of silently disabling a check',
  },
  {
    file: 'approve-invoice.json',
    node: 'Check approval',
    source: 'src/nodes/check-approval.ts',
    why: "normalizes a reviewer's corrected Sheets row and decides, with one tested rule set, whether it can be approved",
  },
  {
    file: 'approve-invoice.json',
    node: 'Render approval note',
    source: 'src/nodes/approval-note.ts',
    why: 'picks the team_locale message table for a refused approval',
  },
  {
    file: 'dev-harness.json',
    node: 'Check config for process-invoice',
    source: 'src/nodes/check-config.ts',
    why: 'validates the loaded config so a bad value fails loudly instead of silently disabling a check',
  },
  {
    file: 'intake-email.json',
    node: 'Classify attachment',
    source: 'src/nodes/classify-attachment.ts',
    why: "sorts the attachment into a PDF, a ZIP or other and rewrites its binary MIME type and extension, which no native node can change",
    perItem: true,
  },
  {
    file: 'process-invoice.json',
    node: 'Find DIAN files',
    source: 'src/nodes/find-dian-files.ts',
    why: "names the unzipped binaries by their file name and type, which the binary keys alone don't carry",
    perItem: true,
  },
  {
    file: 'process-invoice.json',
    node: 'Read DIAN invoice',
    source: 'src/nodes/read-dian-invoice.ts',
    why: 'parses the DIAN XML and the invoice embedded in it as text, which needs two XML reads, and applies the same tested rules as a model reply',
  },
  {
    file: 'daily-summary.json',
    node: 'Render summary',
    source: 'src/nodes/render-summary.ts',
    why: 'renders escaped HTML tables and per-currency money formats from the summary row',
  },
  {
    file: 'error-handler.json',
    node: 'Render error alert',
    source: 'src/nodes/error-alert.ts',
    why: 'picks the team_locale message table and assembles the plain-text subject and body from it',
  },
];

export const TEXT_PARAMS: readonly TextParamEntry[] = [
  { file: 'extract-invoice.json', node: 'Extract from text', parameter: 'inputSchema', source: 'schemas/invoice.schema.json' },
  { file: 'extract-invoice.json', node: 'Extract from text', parameter: 'options.systemPromptTemplate', source: 'prompts/extract-invoice.md' },
  { file: 'extract-invoice.json', node: 'Request settings', parameter: 'assignments:system', source: 'prompts/extract-invoice.md' },
  { file: 'extract-invoice.json', node: 'Request settings', parameter: 'assignments:schema_json', source: 'schemas/invoice.schema.json' },
  { file: 'process-invoice.json', node: 'Save invoice', parameter: 'query', source: 'db/queries/save-invoice.sql' },
  { file: 'process-invoice.json', node: 'Look up the original', parameter: 'query', source: 'db/queries/find-original.sql' },
  { file: 'process-invoice.json', node: 'Record duplicate', parameter: 'query', source: 'db/queries/record-outcome.sql' },
  { file: 'process-invoice.json', node: 'Save Drive link', parameter: 'query', source: 'db/queries/save-drive-link.sql' },
  { file: 'process-invoice.json', node: 'Record outcome', parameter: 'query', source: 'db/queries/record-outcome.sql' },
  { file: 'process-invoice.json', node: 'Record AI cost', parameter: 'query', source: 'db/queries/record-cost.sql' },
  { file: 'intake-email.json', node: 'Record event', parameter: 'query', source: 'db/queries/record-event.sql' },
  { file: 'intake-email.json', node: 'Record unsupported attachment', parameter: 'query', source: 'db/queries/record-unsupported.sql' },
  { file: 'daily-summary.json', node: 'Query summary', parameter: 'query', source: 'db/queries/daily-summary.sql' },
  { file: 'approve-invoice.json', node: 'Save approval', parameter: 'query', source: 'db/queries/approve-invoice.sql' },
];

export const BUILD_ENTRIES: readonly BuildEntry[] = [...CODE_NODES, ...TEXT_PARAMS];
