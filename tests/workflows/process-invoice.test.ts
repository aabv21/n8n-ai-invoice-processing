import { describe, expect, test } from 'vitest';
import { listJsonFiles, readWorkflow, type WorkflowNode } from '../../scripts/lib/workflow.ts';
import { evaluateExpression, evaluateSegments } from '../helpers/expression.ts';
import { nodeOf, sourcesOf, workflowFile } from '../helpers/workflow-file.ts';

interface MainConnections {
  main: { node: string }[][];
}

const wf = workflowFile('process-invoice.json');

// Use the document carries the file every later step reads: the PDF as it came, or a ZIP's
// contents. A ZIP that can't be read is filed whole, so Attach the ZIP takes it from the trigger.
test('the document is re-attached from Use the document before the retry, the PDF fallback and the upload', () => {
  for (const merge of ['Attach PDF for retry', 'Attach file for Drive', 'Attach PDF for fallback']) {
    expect(nodeOf(wf, merge).parameters).toMatchObject({ mode: 'combine', combineBy: 'combineByPosition' });
    expect(sourcesOf(wf, merge, 0)).toEqual(['Use the document']);
  }
  expect(sourcesOf(wf, 'Attach the ZIP', 0)).toEqual(['When called']);
  expect(sourcesOf(wf, 'Use the document', 0).sort()).toEqual(['Attach the ZIP', 'Has a file to read?', 'Is ZIP?']);
});
test('both attempts call extract-invoice', () => {
  for (const n of ['Extract with default model', 'Retry with stronger model'])
    expect(nodeOf(wf, n).parameters.workflowId).toMatchObject({ value: 'mgpExtractInv001' });
});
test('Sheets rows are written by key, not appended blindly', () => {
  for (const [n, key] of [['Append invoice row', 'invoice_id'], ['Append item rows', 'item_key']] as const) {
    expect(nodeOf(wf, n).parameters).toMatchObject({ operation: 'appendOrUpdate', options: { cellFormat: 'RAW' } });
    expect((nodeOf(wf, n).parameters.columns as { matchingColumns: string[] }).matchingColumns).toEqual([key]);
    // The config value is a tab name ("Items"/"Invoices"), not a numeric sheet id: in 'id' mode
    // n8n compares sheetId === parseInt(value), which is always NaN for a name.
    expect(nodeOf(wf, n).parameters.sheetName).toMatchObject({ mode: 'name' });
  }
});
test('item rows run before the outcome is recorded', () =>
  expect((nodeOf(wf, 'Split items').position as number[])[1]).toBeLessThan((nodeOf(wf, 'Append invoice row').position as number[])[1] ?? 0));
test('every path converges on Prepare record', () => expect(sourcesOf(wf, 'Prepare record', 0).sort()).toEqual([
  'Fall back to the PDF?', 'Needs retry?', 'Retry with stronger model', 'Route the document', 'Skip: over AI budget', 'Skip: too many pages',
  'Skip: unreadable PDF']));

// Regression-prone wiring that a careless edit could silently invert or that a UI save could
// quietly reset to its default.
test('every Postgres node, across workflows, is typeVersion 2.8 or later', () => {
  const found: WorkflowNode[] = [];
  for (const file of listJsonFiles('workflows')) {
    for (const node of readWorkflow(file).nodes) {
      if (node.type === 'n8n-nodes-base.postgres') found.push(node);
    }
  }
  expect(found.length).toBeGreaterThan(0);
  for (const node of found) expect(node.typeVersion).toBeGreaterThanOrEqual(2.8);
});
test('every position merge resolves a field clash in favor of the later input', () => {
  for (const merge of ['Attach PDF for retry', 'Attach file for Drive', 'Attach the ZIP', 'Attach PDF for fallback']) {
    const options = nodeOf(wf, merge).parameters.options as { clashHandling?: { values?: { resolveClash?: string } } };
    expect(options.clashHandling?.values?.resolveClash).toBe('preferLast');
  }
});
test('the duplicate, retry, and page-count decisions route true/false to the documented branches', () => {
  const connections = wf.connections as Record<string, MainConnections>;
  const expected: Record<string, readonly [string, string]> = {
    'Is duplicate?': ['Look up the original', 'Ensure year folder'],
    'Is duplicate conflicting?': ['Label as review (conflicting duplicate)', 'Label as duplicate'],
    'Needs retry?': ['Attach PDF for retry', 'Prepare record'],
    'Too many pages?': ['Skip: too many pages', 'Over AI budget?'],
    'Over AI budget?': ['Skip: over AI budget', 'Extract with default model'],
    'Is ZIP?': ['Unzip', 'Use the document'],
    'Has a file to read?': ['Use the document', 'Skip: no invoice in ZIP'],
    'Fall back to the PDF?': ['Attach PDF for fallback', 'Prepare record'],
  };
  for (const [node, [first, second]] of Object.entries(expected)) {
    const branches = connections[node]!.main;
    expect(branches[0]!.map((c) => c.node)).toEqual([first]);
    expect(branches[1]!.map((c) => c.node)).toEqual([second]);
  }
});
test('a conflicting duplicate (different total or issue date) gets the Review label, not Duplicate', () => {
  const conditions = nodeOf(wf, 'Is duplicate conflicting?').parameters.conditions as { combinator: string; conditions: { leftValue: string }[] };
  expect(conditions.combinator).toBe('or');
  const leftValues = conditions.conditions.map((c) => c.leftValue).join(' ');
  expect(leftValues).toContain("$('Look up the original').first().json.total");
  expect(leftValues).toContain("$('Look up the original').first().json.issue_date");
  expect(leftValues).toContain('.invoice.total');
  expect(leftValues).toContain('.invoice.issue_date');
});
// find-original.sql returns issue_date as YYYY-MM-DD text, so the IF compares it directly, with no
// String(...).slice(0, 10) workaround for a JS Date.
test('the issue-date comparison compares the SQL-formatted string directly, with no Date coercion', () => {
  const conditions = nodeOf(wf, 'Is duplicate conflicting?').parameters.conditions as { conditions: { leftValue: string }[] };
  const dateCondition = conditions.conditions.find((c) => c.leftValue.includes('.issue_date'));
  expect(dateCondition?.leftValue).not.toContain('String(');
  expect(dateCondition?.leftValue).not.toContain('.slice(');
  expect(dateCondition?.leftValue).toBe(
    "={{ $('Look up the original').first().json.issue_date !== $('Prepare record').first().json.invoice.issue_date }}",
  );
});

// The save statement's snapshot can miss an original that a concurrent save committed (two copies
// in one poll), so every duplicate is compared against its original read back in a new statement.
test('a duplicate looks up its original in a new statement before the comparison', () => {
  expect(sourcesOf(wf, 'Look up the original', 0)).toEqual(['Is duplicate?']);
  expect(sourcesOf(wf, 'Is duplicate conflicting?', 0)).toEqual(['Look up the original']);
  const lookup = nodeOf(wf, 'Look up the original');
  expect(lookup).toMatchObject({ type: 'n8n-nodes-base.postgres', typeVersion: 2.8, retryOnFail: true, maxTries: 3, waitBetweenTries: 1000 });
  const queryReplacement = (lookup.parameters.options as { queryReplacement: string }).queryReplacement;
  expect(evaluateSegments(queryReplacement, {
    nodes: { 'Prepare record': { invoice: { supplier_tax_id: '9013845522', invoice_number: 'BE-2041' }, cufe: null }, 'Save invoice': { cufe_conflict: false } },
  })).toEqual(['9013845522', 'BE-2041', null]);
  const dian = { 'Prepare record': { invoice: { supplier_tax_id: '9003731154', invoice_number: 'CEV1187' }, cufe: 'ab12' } };
  expect(evaluateSegments(queryReplacement, { nodes: { ...dian, 'Save invoice': { cufe_conflict: false } } })[2]).toBe('ab12');
  // A CUFE another invoice holds under another key was dropped from the save, so the lookup goes by the key alone.
  expect(evaluateSegments(queryReplacement, { nodes: { ...dian, 'Save invoice': { cufe_conflict: true } } })[2]).toBe('');
});

describe('Is duplicate conflicting?', () => {
  const conditions = () => (nodeOf(wf, 'Is duplicate conflicting?').parameters.conditions as { conditions: { leftValue: string }[] })
    .conditions.map((c) => c.leftValue);
  const PREPARED = { invoice: { supplier_tax_id: '9013845522', invoice_number: 'BE-2041', total: 2082500, issue_date: '2026-10-03' } };
  const KEY = { supplier_tax_id: '9013845522', invoice_number: 'BE-2041' };
  const conflicting = (original: Record<string, unknown>) =>
    conditions().some((leftValue) => evaluateExpression(leftValue, { nodes: { 'Look up the original': original, 'Prepare record': PREPARED } }) === true);

  // A genuine re-send, or a copy that raced the original in the same poll: the lookup runs after
  // the race, so it sees the winner's committed row and the values agree.
  test('a duplicate, racing or not, with a matching total and date is not conflicting', () =>
    expect(conflicting({ id: '7', ...KEY, total: '2082500.00', issue_date: '2026-10-03' })).toBe(false));
  test('a duplicate, racing or not, with a different total or issue date is conflicting', () => {
    expect(conflicting({ id: '7', ...KEY, total: '3082500.00', issue_date: '2026-10-03' })).toBe(true);
    expect(conflicting({ id: '7', ...KEY, total: '2082500.00', issue_date: '2026-10-04' })).toBe(true);
  });
  // A CUFE match alone is not a duplicate: an original found by its CUFE must also hold the same
  // supplier NIT and invoice number, or a forged CUFE could suppress a genuine invoice.
  test('an original found by its CUFE under another supplier NIT or invoice number is conflicting', () => {
    expect(conflicting({ id: '7', ...KEY, invoice_number: 'BE-9999', total: '2082500.00', issue_date: '2026-10-03' })).toBe(true);
    expect(conflicting({ id: '7', ...KEY, supplier_tax_id: '9001112223', total: '2082500.00', issue_date: '2026-10-03' })).toBe(true);
  });
  // Fail closed: a duplicate whose original can't be read back goes to a person, never to Duplicate.
  test('a duplicate whose original is not found is conflicting', () =>
    expect(conflicting({ id: null, supplier_tax_id: null, invoice_number: null, total: null, issue_date: null })).toBe(true));
});
test('Record duplicate links the original it looked up, or sends an empty id when there was none', () => {
  const queryReplacement = (nodeOf(wf, 'Record duplicate').parameters.options as { queryReplacement: string }).queryReplacement;
  const values = (id: unknown) => evaluateSegments(queryReplacement, {
    nodes: { 'When called': { event_id: 'm2:attachment_0' }, 'Look up the original': { id } },
  });
  expect(values('7')).toEqual(['m2:attachment_0', 'duplicate', '7']);
  expect(values(null)).toEqual(['m2:attachment_0', 'duplicate', '']);
});
test('a conflicting duplicate still records the duplicate outcome, linked to the original', () => {
  const connections = wf.connections as Record<string, MainConnections>;
  expect(connections['Label as review (conflicting duplicate)']!.main[0]!.map((c) => c.node)).toEqual(['Record duplicate']);
  const labelIds = nodeOf(wf, 'Label as review (conflicting duplicate)').parameters.labelIds;
  expect(String(labelIds)).toContain('config.gmail.label_ids.review');
});
test('Extract text continues on error instead of failing the execution, into the unreadable-PDF branch', () => {
  expect(nodeOf(wf, 'Extract text').onError).toBe('continueErrorOutput');
  const connections = wf.connections as Record<string, MainConnections>;
  expect(connections['Extract text']!.main[1]!.map((c) => c.node)).toEqual(['Skip: unreadable PDF']);
});
test('too many pages? also routes on text length, past max_text_chars', () => {
  const leftValue = (nodeOf(wf, 'Too many pages?').parameters.conditions as { conditions: { leftValue: string }[] }).conditions[0]?.leftValue;
  expect(leftValue).toContain('numpages > $json.config.extraction.max_pages');
  expect(leftValue).toContain('text.length > $json.config.extraction.max_text_chars');
});
test('the skip reason names which limit was exceeded', () => {
  const skipReason = (nodeOf(wf, 'Skip: too many pages').parameters.assignments as { assignments: { name: string; value: string }[] })
    .assignments.find((a) => a.name === 'skip_reason')?.value;
  expect(skipReason).toContain('too_many_pages');
  expect(skipReason).toContain('too_much_text');
});
test('Save invoice binds the record\'s cost as the thirteenth value and its CUFE as the fourteenth', () => {
  const queryReplacement = (nodeOf(wf, 'Save invoice').parameters.options as { queryReplacement: string }).queryReplacement;
  const values = evaluateSegments(queryReplacement, {
    json: { event_id: 'm1:attachment_0', received_at: 't', status: 'ok', reasons: [], path: 'dian_xml', model: null, attempt: 0, invoice: {}, raw: {}, file: { name: 'f', folder: 'g' }, cost_usd: 0, cufe: 'ab12' },
    nodes: { 'When called': { message_id: 'm1' } },
  });
  expect(values).toHaveLength(14);
  expect(values[12]).toBe(0);
  expect(values[13]).toBe('ab12');
});
const leftOf = (node: string) => (nodeOf(wf, node).parameters.conditions as { conditions: { leftValue: string }[] }).conditions[0]!.leftValue;
const calledWith = (ai_spent_usd: number, daily_budget_usd = 2) =>
  ({ 'When called': { ai_spent_usd, config: { ai: { daily_budget_usd, retry_model: 'claude-sonnet-5-5' } } } });

describe('Over AI budget?', () => {
  const over = (spent: number, budget = 2) => evaluateExpression(leftOf('Over AI budget?'), { nodes: calledWith(spent, budget) });
  test('Over AI budget? is true at or past daily_budget_usd', () => {
    expect(over(2)).toBe(true);
    expect(over(1.99)).toBe(false);
    expect(over(3)).toBe(true);
    expect(over(0, 0)).toBe(true);
  });
  // Fail closed: a missing or non-numeric spend, as on a retried run that lost it, never opens the gate.
  test('Over AI budget? is true when the spend is missing or not a number', () => {
    const missing = { 'When called': { config: { ai: { daily_budget_usd: 2 } } } };
    const withSpend = (ai_spent_usd: unknown) => ({ 'When called': { ai_spent_usd, config: { ai: { daily_budget_usd: 2 } } } });
    for (const nodes of [missing, withSpend(null), withSpend(undefined), withSpend('1'), withSpend(Number.NaN)]) {
      expect(evaluateExpression(leftOf('Over AI budget?'), { nodes })).toBe(true);
    }
    expect(evaluateExpression(leftOf('Over AI budget?'), { nodes: withSpend(0) })).toBe(false);
  });
  test('an over-budget invoice skips extraction into Prepare record', () => {
    const connections = wf.connections as Record<string, MainConnections>;
    expect(connections['Over AI budget?']!.main[0]!.map((c) => c.node)).toEqual(['Skip: over AI budget']);
    expect(connections['Skip: over AI budget']!.main[0]!.map((c) => c.node)).toEqual(['Prepare record']);
    const assignments = (nodeOf(wf, 'Skip: over AI budget').parameters.assignments as { assignments: { name: string; value: string }[] }).assignments;
    expect(assignments.find((a) => a.name === 'skip_reason')?.value).toBe('ai_budget_exceeded');
    expect(assignments.map((a) => a.name).sort()).toEqual(['event_id', 'received_at', 'skip_reason']);
  });
  // A bulk resend after the day's budget is spent: every attachment reads the same exhausted spend,
  // so each one is skipped, and the skip branch can reach no AI call and no retry.
  test('a mass resend with the budget spent reaches review with no AI call and no retry', () => {
    const reachable = (from: string, seen = new Set<string>()): Set<string> => {
      if (seen.has(from)) return seen;
      seen.add(from);
      const byType = (wf.connections as Record<string, Record<string, { node: string }[][]>>)[from] ?? {};
      for (const branches of Object.values(byType)) for (const branch of branches) for (const c of branch) reachable(c.node, seen);
      return seen;
    };
    const downstream = reachable('Skip: over AI budget');
    for (const node of ['Extract with default model', 'Needs retry?', 'Attach PDF for retry', 'Retry with stronger model']) {
      expect(downstream.has(node), node).toBe(false);
    }
    // The gate reads the spend of the event's own Record event, so a resend with the budget spent skips every attachment.
    expect(evaluateExpression(leftOf('Over AI budget?'), { nodes: calledWith(2.4) })).toBe(true);
  });
});
test('the AI budget decision sits before every extraction call', () => {
  expect(sourcesOf(wf, 'Over AI budget?', 0)).toEqual(['Too many pages?']);
  expect(sourcesOf(wf, 'Extract with default model', 0)).toEqual(['Over AI budget?']);
});
test('the retry passes the first pass\'s cost as prior_cost_usd, and the first pass starts from zero', () => {
  const value = (node: string) => (nodeOf(wf, node).parameters.workflowInputs as { value: Record<string, unknown> }).value.prior_cost_usd;
  expect(evaluateExpression(value('Retry with stronger model') as string, { json: { cost_usd: 0.0125 } })).toBe(0.0125);
  expect(value('Extract with default model')).toBe(0);
});
test("the first pass's cost is saved on its event in a branch beside Needs retry?", () => {
  const connections = wf.connections as Record<string, MainConnections>;
  expect(connections['Extract with default model']!.main[0]!.map((c) => c.node).sort()).toEqual(['Needs retry?', 'Record AI cost']);
  const node = nodeOf(wf, 'Record AI cost');
  expect(node).toMatchObject({ type: 'n8n-nodes-base.postgres', typeVersion: 2.8, retryOnFail: true, maxTries: 3, waitBetweenTries: 1000 });
  const queryReplacement = (node.parameters.options as { queryReplacement: string }).queryReplacement;
  expect(evaluateSegments(queryReplacement, { json: { event_id: 'm1:attachment_0', cost_usd: 0.004 } })).toEqual(['m1:attachment_0', 0.004]);
  // A dead end: nothing downstream reads its output, so Needs retry? keeps the extraction item.
  expect(connections['Record AI cost']).toBeUndefined();
});
test('When called takes the day\'s AI spend', () => {
  const inputs = (nodeOf(wf, 'When called').parameters.workflowInputs as { values: { name: string; type: string }[] }).values;
  expect(inputs).toContainEqual({ name: 'ai_spent_usd', type: 'number' });
});

describe('Needs retry?', () => {
  const left = () => leftOf('Needs retry?');
  const when = (json: Record<string, unknown>, ai: Record<string, unknown> = { retry_model: 'claude-sonnet-5-5' }) =>
    evaluateExpression(left(), { json: { cost_usd: 0, ...json }, nodes: { 'When called': { ai_spent_usd: 0, config: { ai: { daily_budget_usd: 2, ...ai } } } } });
  test('Needs retry? is false when the retry would cross the budget', () => {
    const cheap = { status: 'review', retry: true, cost_usd: 0.02 };
    const retry = (spent: number) => evaluateExpression(left(), { json: cheap, nodes: calledWith(spent) });
    expect(retry(1.99)).toBe(false);
    expect(retry(1)).toBe(true);
  });
  test("Needs retry? is false for a review the model can't change", () =>
    expect(when({ status: 'review', retry: false })).toBe(false));
  test('Needs retry? is true for a retryable review', () =>
    expect(when({ status: 'review', retry: true })).toBe(true));
  test('Needs retry? is false when the retry model is empty or missing', () => {
    expect(when({ status: 'review', retry: true }, { retry_model: '' })).toBe(false);
    expect(when({ status: 'review', retry: true }, {})).toBe(false);
  });
});
test('the retry runs at retry_effort', () => {
  const effort = (nodeOf(wf, 'Retry with stronger model').parameters.workflowInputs as { value: Record<string, string> }).value.effort;
  expect(effort).toBe("={{ $('When called').first().json.config.ai.retry_effort }}");
});
test('a missing retry model is treated the same as an empty one', () => {
  // config.ai.retry_model turning the retry off is documented for an *empty* string; a config
  // that omits the key entirely must not read as "a retry model is configured".
  const conditions = nodeOf(wf, 'Needs retry?').parameters.conditions as { conditions: { leftValue: string }[] };
  expect(conditions.conditions[0]?.leftValue).toContain("retry_model ?? '') !== ''");
});
test('the duplicate and outcome paths anchor to their actual source node, not a same-item shorthand', () => {
  // "Record duplicate" and "Record outcome"/"Label email" each run after a Gmail or Sheets node
  // that replaces $json with its own API response, so the value they need is no longer on the
  // current item - it has to be read back from the node that actually produced it.
  const recordDuplicate = nodeOf(wf, 'Record duplicate').parameters.options as { queryReplacement?: string };
  expect(recordDuplicate.queryReplacement).toContain("$('Look up the original').first().json.id");

  const labelEmail = nodeOf(wf, 'Label email').parameters.labelIds;
  expect(String(labelEmail)).toContain("$('Save Drive link').first().json.invoice");

  const recordOutcome = nodeOf(wf, 'Record outcome').parameters.options as { queryReplacement?: string };
  expect(recordOutcome.queryReplacement).toContain("$('Save Drive link').first().json.invoice");
});

// The text-or-vision decision stays an expression (native-first), so its edges are pinned here:
// non-whitespace characters per page against min_text_chars_per_page.
describe("Extract with default model's path", () => {
  const path = () =>
    ((nodeOf(wf, 'Extract with default model').parameters.workflowInputs as { value: Record<string, string> }).value.path)!;
  const route = (text: string, numpages = 1) =>
    evaluateExpression(path(), { json: { text, numpages, config: { extraction: { min_text_chars_per_page: 100 } } } });

  test('a page with exactly min_text_chars_per_page non-whitespace characters takes the text path', () => {
    expect(route('x'.repeat(100))).toBe('text');
    expect(route('x'.repeat(99))).toBe('vision');
    expect(route('x'.repeat(199), 2)).toBe('vision');
  });
  test("whitespace doesn't count toward the text path", () => expect(route('x'.repeat(99) + ' '.repeat(500) + '\n\t')).toBe('vision'));
  test('accented characters count as text', () => expect(route('í'.repeat(100))).toBe('text'));
});

describe('a ZIP attachment (a DIAN e-invoice)', () => {
  const connections = () => wf.connections as Record<string, MainConnections>;
  const assignmentsOf = (name: string) => (nodeOf(wf, name).parameters.assignments as { assignments: { name: string; value: unknown }[] }).assignments;

  test('When called takes the attachment kind, and only a zip goes to Unzip', () => {
    const inputs = (nodeOf(wf, 'When called').parameters.workflowInputs as { values: { name: string; type: string }[] }).values;
    expect(inputs).toContainEqual({ name: 'kind', type: 'string' });
    expect(sourcesOf(wf, 'Is ZIP?', 0)).toEqual(['When called']);
    for (const [kind, zip] of [['zip', true], ['pdf', false], [undefined, false]] as const) {
      expect(evaluateExpression(leftOf('Is ZIP?'), { json: { kind } }), String(kind)).toBe(zip);
    }
  });

  test('Unzip decompresses the attachment, and a ZIP it cannot open goes to review as unreadable_zip', () => {
    expect(nodeOf(wf, 'Unzip')).toMatchObject({
      // 1.1 is the newest Compression version n8n 2.45.7 ships; its decompress takes the same parameters.
      type: 'n8n-nodes-base.compression', typeVersion: 1.1, onError: 'continueErrorOutput',
      parameters: { operation: 'decompress', binaryPropertyName: '={{ $json.binary_key }}', outputPrefix: 'file_' },
    });
    expect(connections().Unzip!.main[0]!.map((c) => c.node)).toEqual(['Find DIAN files']);
    expect(connections().Unzip!.main[1]!.map((c) => c.node)).toEqual(['Skip: unreadable ZIP']);
    expect(nodeOf(wf, 'Find DIAN files')).toMatchObject({ type: 'n8n-nodes-base.code', parameters: { mode: 'runOnceForEachItem' } });
  });

  test('a ZIP with neither an XML nor a PDF, and one that cannot be opened, are filed whole for review', () => {
    for (const [skip, reason] of [['Skip: unreadable ZIP', 'unreadable_zip'], ['Skip: no invoice in ZIP', 'no_invoice_in_zip']] as const) {
      const byName = Object.fromEntries(assignmentsOf(skip).map((a) => [a.name, a.value]));
      expect(byName).toEqual({
        skip_reason: reason, file_ext: 'zip',
        event_id: "={{ $('When called').first().json.event_id }}", received_at: "={{ $('When called').first().json.received_at }}",
      });
      expect(connections()[skip]!.main[0]!).toEqual([{ node: 'Attach the ZIP', type: 'main', index: 1 }]);
    }
    expect(connections()['Attach the ZIP']!.main[0]!.map((c) => c.node)).toEqual(['Use the document']);
  });

  test('Has a file to read? is true when the ZIP holds an XML or a PDF', () => {
    const has = (xml_key: string, pdf_key: string) => evaluateExpression(leftOf('Has a file to read?'), { json: { xml_key, pdf_key } });
    expect(has('file_0', 'file_1')).toBe(true);
    expect(has('file_0', '')).toBe(true);
    expect(has('', 'file_0')).toBe(true);
    expect(has('', '')).toBe(false);
  });

  describe('Route the document', () => {
    const rules = () => (nodeOf(wf, 'Route the document').parameters.rules as { values: { conditions: { conditions: { leftValue: string }[] } }[] }).values;
    const route = (json: Record<string, unknown>): number => {
      const index = rules().findIndex((rule) => evaluateExpression(rule.conditions.conditions[0]!.leftValue, { json }) !== '');
      return index === -1 ? rules().length : index;
    };
    test('a skip goes to Prepare record, an XML to Read XML, and anything else (a PDF) to Extract text', () => {
      expect(connections()['Route the document']!.main.map((branch) => branch.map((c) => c.node))).toEqual([['Prepare record'], ['Read XML'], ['Extract text']]);
      expect(nodeOf(wf, 'Route the document').parameters.options).toMatchObject({ fallbackOutput: 'extra' });
      expect(route({ skip_reason: 'unreadable_zip', binary_key: 'attachment_0' })).toBe(0);
      expect(route({ xml_key: 'file_0', pdf_key: 'file_1' })).toBe(1);
      expect(route({ xml_key: '', pdf_key: 'file_0' })).toBe(2);
      expect(route({ binary_key: 'attachment_0', kind: 'pdf' })).toBe(2);
    });
  });

  test('Read XML reads the XML as text, keeping the PDF, and Describe the DIAN XML hands Read DIAN invoice its whole input', () => {
    expect(nodeOf(wf, 'Read XML')).toMatchObject({
      type: 'n8n-nodes-base.extractFromFile', typeVersion: 1.2,
      parameters: { operation: 'text', binaryPropertyName: '={{ $json.xml_key }}', destinationKey: 'xml', options: { keepSource: 'both' } },
    });
    // Read PDF text feeds it from both its outputs; see the next test.
    expect([...new Set(sourcesOf(wf, 'Describe the DIAN XML', 0))].sort()).toEqual(['Has a PDF to compare?', 'Read PDF text']);
    expect(sourcesOf(wf, 'Read DIAN invoice', 0)).toEqual(['Describe the DIAN XML']);
    const byName = Object.fromEntries(assignmentsOf('Describe the DIAN XML').map((a) => [a.name, a.value]));
    expect(byName).toEqual({
      xml: "={{ $('Read XML').first().json.xml }}",
      event_id: "={{ $('When called').first().json.event_id }}",
      received_at: "={{ $('When called').first().json.received_at }}",
      rules: "={{ $('When called').first().json.config.validation }}",
      today: '={{ $now.toISODate() }}',
      pdf_key: "={{ $('Use the document').first().json.pdf_key }}",
      pdf_text: "={{ $json.text ?? '' }}",
    });
  });

  // Nothing verifies the XML's signature, so the ZIP's PDF is read too, and Read DIAN invoice
  // checks the XML's number, NIT and total against its text layer.
  test("the ZIP's PDF text is read for the cross-check, and a PDF that can't be read still reaches it, as no text", () => {
    expect(sourcesOf(wf, 'Has a PDF to compare?', 0)).toEqual(['Read XML']);
    expect(evaluateExpression(leftOf('Has a PDF to compare?'), { json: { pdf_key: 'file_1' } })).toBe(true);
    expect(evaluateExpression(leftOf('Has a PDF to compare?'), { json: { pdf_key: '' } })).toBe(false);
    expect(connections()['Has a PDF to compare?']!.main.map((branch) => branch.map((c) => c.node))).toEqual([['Read PDF text'], ['Describe the DIAN XML']]);
    expect(nodeOf(wf, 'Read PDF text')).toMatchObject({
      type: 'n8n-nodes-base.extractFromFile', typeVersion: 1.2, onError: 'continueErrorOutput',
      parameters: { operation: 'pdf', binaryPropertyName: '={{ $json.pdf_key }}', options: { joinPages: true, keepSource: 'json' } },
    });
    expect(connections()['Read PDF text']!.main.map((branch) => branch.map((c) => c.node))).toEqual([['Describe the DIAN XML'], ['Describe the DIAN XML']]);
    const pdfText = assignmentsOf('Describe the DIAN XML').find((a) => a.name === 'pdf_text')!.value as string;
    expect(evaluateExpression(pdfText, { json: { text: 'Total $ 1.656.480' } })).toBe('Total $ 1.656.480');
    expect(evaluateExpression(pdfText, { json: { error: 'Invalid PDF structure' } })).toBe('');
  });

  test('Fall back to the PDF? sends a fallback back to Extract text with the ZIP\'s PDF attached', () => {
    expect(evaluateExpression(leftOf('Fall back to the PDF?'), { json: { fallback: 'pdf' } })).toBe(true);
    expect(evaluateExpression(leftOf('Fall back to the PDF?'), { json: { status: 'ok', path: 'dian_xml' } })).toBe(false);
    expect(connections()['Attach PDF for fallback']!.main[0]!.map((c) => c.node)).toEqual(['Extract text']);
    expect(sourcesOf(wf, 'Extract text', 0).sort()).toEqual(['Attach PDF for fallback', 'Route the document']);
  });

  // The XML path costs nothing: from Read XML, the only way to a model call is the PDF fallback.
  test('a DIAN invoice read from its XML reaches no AI node, no budget gate and no cost record', () => {
    const reachable = (from: string, blocked: ReadonlySet<string>, seen = new Set<string>()): Set<string> => {
      if (seen.has(from) || blocked.has(from)) return seen;
      seen.add(from);
      const byType = (wf.connections as Record<string, Record<string, { node: string }[][]>>)[from] ?? {};
      for (const branches of Object.values(byType)) for (const branch of branches) for (const c of branch) reachable(c.node, blocked, seen);
      return seen;
    };
    const downstream = reachable('Read XML', new Set(['Attach PDF for fallback']));
    for (const node of ['Over AI budget?', 'Extract with default model', 'Record AI cost', 'Needs retry?', 'Retry with stronger model']) {
      expect(downstream.has(node), node).toBe(false);
    }
    expect(downstream.has('Save invoice')).toBe(true);
  });
});
