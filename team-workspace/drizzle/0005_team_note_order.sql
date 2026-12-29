ALTER TABLE records ADD COLUMN note_position INTEGER;
WITH ranked AS (
  SELECT id, ROW_NUMBER() OVER (ORDER BY updated DESC, id ASC) - 1 AS position
  FROM records WHERE kind = 'teamnote'
)
UPDATE records SET note_position = (SELECT position FROM ranked WHERE ranked.id = records.id)
WHERE kind = 'teamnote';
