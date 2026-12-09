-- Records an attachment intake-email doesn't read (neither a PDF nor a ZIP, such as a signature
-- logo or a loose XML) as a finished event with outcome 'unsupported', so the daily summary lists
-- it instead of it disappearing unseen. Once per attachment: a re-delivered email hits ON CONFLICT
-- DO NOTHING, which n8n's Postgres node reports as one {success: true} item; nothing reads it.
-- Parameters, in order: event_id (text), file_name (text)
INSERT INTO processed_events (source, event_id, file_name, outcome)
VALUES ('gmail', $1, $2, 'unsupported')
ON CONFLICT DO NOTHING;
