import { expect, test } from 'vitest';
import { nodeOf, sourcesOf, workflowFile } from '../helpers/workflow-file.ts';

const wf = workflowFile('gmail-entry.json');

// A DIAN e-invoice arrives as a ZIP, often with no loose PDF, so the query takes either; Gmail's
// {a b} is an OR.
test('the trigger polls labeled PDFs and ZIPs every minute, read or unread', () => expect(nodeOf(wf, 'Gmail Trigger')).toMatchObject({
  typeVersion: 1.4,
  parameters: {
    simple: false, maxResults: 10, pollTimes: { item: [{ mode: 'everyMinute' }] },
    filters: { q: 'label:invoices has:attachment {filename:pdf filename:zip} -label:processed -label:review -label:duplicate', readStatus: 'both' },
    options: { downloadAttachments: true, dataPropertyAttachmentsPrefixName: 'attachment_' } } }));

test('the whole poll feeds Hand to intake, nothing else', () =>
  expect(sourcesOf(wf, 'Hand to intake', 0)).toEqual(['Gmail Trigger']));

// Regression-prone wiring that a careless edit could silently invert or that a UI save could
// quietly reset to its default.
test('a failed handoff to intake fires the error workflow, not a silent retry', () => {
  const node = nodeOf(wf, 'Hand to intake');
  expect(node.parameters).toMatchObject({
    mode: 'once', workflowId: { value: 'mgpIntakeEmail01' }, options: { waitForSubWorkflow: true } });
  expect(node.retryOnFail).not.toBe(true);
  expect(node.onError).toBeUndefined();
});
test('intake-email accepts the whole caller item, so Hand to intake carries no field mapping', () => {
  // ExecuteWorkflow's builder hint says to omit workflowInputs when the target trigger accepts all
  // data (checked against the compiled node source): the caller's whole item, binary included,
  // passes through, so an empty or missing mapping loses nothing.
  expect(nodeOf(wf, 'Hand to intake').parameters.workflowInputs).toBeUndefined();
});
