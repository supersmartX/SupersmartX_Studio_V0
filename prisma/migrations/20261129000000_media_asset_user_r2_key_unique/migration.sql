-- G3: Enforce createMediaAsset idempotency at the database level.
-- The service treats assets as unique by (user_id, r2_key) and resolves a
-- concurrent duplicate completion by catching P2002 and returning the raced
-- row. That contract needs an actual unique constraint to fire on.
--
-- Replaces the redundant single-column r2_key index: every r2Key lookup in the
-- codebase is scoped by user_id, so the composite unique index covers it.

DROP INDEX IF EXISTS "media_assets_r2_key_idx";

CREATE UNIQUE INDEX IF NOT EXISTS "media_assets_user_id_r2_key_key"
  ON "media_assets"("user_id", "r2_key");
