-- Remove retired editor-only settings from all saved composition timelines.
UPDATE "project_compositions"
SET
  "timeline" = "timeline" - 'motion' - 'platformTemplate',
  "version" = "version" + 1,
  "updated_at" = CURRENT_TIMESTAMP
WHERE jsonb_typeof("timeline") = 'object'
  AND ("timeline" ? 'motion' OR "timeline" ? 'platformTemplate');
