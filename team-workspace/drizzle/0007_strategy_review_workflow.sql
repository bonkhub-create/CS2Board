-- Move existing strategies into review without removing or copying any records.
-- Preserve identifiers, board data, notes, authors, comments and timestamps.
UPDATE records
SET data = json_set(data, '$.status', 'For Review'), version = version + 1
WHERE kind = 'strategy' AND COALESCE(json_extract(data, '$.status'), '') <> 'For Review';
