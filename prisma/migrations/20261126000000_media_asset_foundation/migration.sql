-- M3: Universal Media Asset Foundation
-- Canonical media assets stored once in R2 and reusable across projects.

CREATE TABLE IF NOT EXISTS "media_assets" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "r2_key" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "duration_seconds" DOUBLE PRECISION,
  "width" INTEGER,
  "height" INTEGER,
  "mime_type" TEXT NOT NULL,
  "size_bytes" BIGINT,
  "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "project_media_assets" (
  "id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "media_asset_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_media_assets_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "media_assets_user_id_created_at_idx"
  ON "media_assets" ("user_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "media_assets_user_id_type_idx"
  ON "media_assets" ("user_id", "type");
CREATE INDEX IF NOT EXISTS "media_assets_r2_key_idx"
  ON "media_assets" ("r2_key");

CREATE UNIQUE INDEX IF NOT EXISTS "project_media_assets_project_id_media_asset_id_key"
  ON "project_media_assets" ("project_id", "media_asset_id");
CREATE INDEX IF NOT EXISTS "project_media_assets_project_id_created_at_idx"
  ON "project_media_assets" ("project_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "project_media_assets_user_id_created_at_idx"
  ON "project_media_assets" ("user_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "project_media_assets_media_asset_id_idx"
  ON "project_media_assets" ("media_asset_id");

DO $$ BEGIN
  ALTER TABLE "media_assets"
    ADD CONSTRAINT "media_assets_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "project_media_assets"
    ADD CONSTRAINT "project_media_assets_project_id_fkey"
    FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "project_media_assets"
    ADD CONSTRAINT "project_media_assets_media_asset_id_fkey"
    FOREIGN KEY ("media_asset_id") REFERENCES "media_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "project_media_assets"
    ADD CONSTRAINT "project_media_assets_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- RLS: internal-only tables, consistent with project foundation.
ALTER TABLE "public"."media_assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."project_media_assets" ENABLE ROW LEVEL SECURITY;

-- Safe backfill: convert existing project recording refs with R2 keys into
-- canonical MediaAsset rows. Deterministic IDs ensure idempotency.
INSERT INTO "media_assets" (
  "id", "user_id", "r2_key", "type", "name", "duration_seconds",
  "width", "height", "mime_type", "size_bytes", "metadata", "created_at"
)
SELECT DISTINCT ON (pr."user_id", pr."r2_key")
  'migrated-rec-' || md5(pr."user_id" || ':' || pr."r2_key") AS id,
  pr."user_id",
  pr."r2_key",
  CASE
    WHEN COALESCE(pr."mime_type", '') LIKE 'audio/%' THEN 'audio'
    WHEN COALESCE(pr."mime_type", '') LIKE 'image/%' THEN 'image'
    ELSE 'video'
  END AS type,
  CASE WHEN pr."name" <> '' THEN pr."name" ELSE 'Recording' END AS name,
  pr."duration_seconds",
  NULL::INTEGER AS width,
  NULL::INTEGER AS height,
  COALESCE(NULLIF(pr."mime_type", ''), 'video/webm') AS mime_type,
  NULL::BIGINT AS size_bytes,
  jsonb_build_object('backfilledFrom', 'project_recordings', 'legacyRecordingId', pr."recording_id") AS metadata,
  pr."created_at"
FROM "project_recordings" pr
WHERE pr."r2_key" IS NOT NULL AND pr."r2_key" <> ''
ON CONFLICT ("id") DO NOTHING;

-- Link backfilled recording assets to their projects.
INSERT INTO "project_media_assets" (
  "id", "project_id", "media_asset_id", "user_id", "created_at"
)
SELECT
  'migrated-link-' || md5(pr."project_id" || ':' || pr."user_id" || ':' || pr."r2_key") AS id,
  pr."project_id",
  'migrated-rec-' || md5(pr."user_id" || ':' || pr."r2_key") AS media_asset_id,
  pr."user_id",
  pr."created_at"
FROM "project_recordings" pr
WHERE pr."r2_key" IS NOT NULL AND pr."r2_key" <> ''
ON CONFLICT ("project_id", "media_asset_id") DO NOTHING;

-- Backfill export artifacts as generated/video media assets where an export
-- record exists. Uses exports.r2_key and exports metadata.
INSERT INTO "media_assets" (
  "id", "user_id", "r2_key", "type", "name", "duration_seconds",
  "width", "height", "mime_type", "size_bytes", "metadata", "created_at"
)
SELECT DISTINCT ON (e."user_id", e."r2_key")
  'migrated-exp-' || md5(e."user_id" || ':' || e."r2_key") AS id,
  e."user_id",
  e."r2_key",
  CASE
    WHEN COALESCE(e."mime_type", '') LIKE 'image/%' THEN 'image'
    WHEN COALESCE(e."mime_type", '') LIKE 'audio/%' THEN 'audio'
    ELSE 'video'
  END AS type,
  'Export ' || LEFT(e."id", 8) AS name,
  NULL::DOUBLE PRECISION AS duration_seconds,
  NULLIF(e."output_width", 0) AS width,
  NULLIF(e."output_height", 0) AS height,
  COALESCE(NULLIF(e."mime_type", ''), 'video/mp4') AS mime_type,
  CASE WHEN e."file_size" > 0 THEN e."file_size"::BIGINT ELSE NULL END AS size_bytes,
  jsonb_build_object('backfilledFrom', 'exports', 'exportId', e."id", 'platform', e."platform") AS metadata,
  e."created_at"
FROM "exports" e
WHERE e."r2_key" IS NOT NULL AND e."r2_key" <> ''
  AND e."user_id" IS NOT NULL
ON CONFLICT ("id") DO NOTHING;

-- Link backfilled export assets to projects through project_export_refs.
INSERT INTO "project_media_assets" (
  "id", "project_id", "media_asset_id", "user_id", "created_at"
)
SELECT
  'migrated-link-exp-' || md5(per."project_id" || ':' || e."user_id" || ':' || e."r2_key") AS id,
  per."project_id",
  'migrated-exp-' || md5(e."user_id" || ':' || e."r2_key") AS media_asset_id,
  per."user_id",
  per."created_at"
FROM "project_export_refs" per
JOIN "exports" e ON e."id" = per."export_id"
WHERE e."r2_key" IS NOT NULL AND e."r2_key" <> ''
  AND e."user_id" IS NOT NULL
ON CONFLICT ("project_id", "media_asset_id") DO NOTHING;
