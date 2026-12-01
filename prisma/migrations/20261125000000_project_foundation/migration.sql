-- M2 Project Foundation
-- Durable user-owned projects with recording/export references and flexible
-- workflow-state metadata for recording, editing, captions, templates and export.

CREATE TABLE "projects" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'draft',
  "kind" TEXT NOT NULL DEFAULT 'recording',
  "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "thumbnail_r2_key" TEXT,
  "last_opened_at" TIMESTAMPTZ(3),
  "archived_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "projects_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "projects_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "project_recordings" (
  "id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "recording_id" TEXT,
  "r2_key" TEXT,
  "name" TEXT NOT NULL DEFAULT '',
  "source_type" TEXT NOT NULL DEFAULT 'master',
  "duration_seconds" DOUBLE PRECISION,
  "file_size_bytes" INTEGER,
  "mime_type" TEXT,
  "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_recordings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "project_recordings_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_recordings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "project_export_refs" (
  "id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "export_id" TEXT,
  "job_id" TEXT,
  "label" TEXT NOT NULL DEFAULT '',
  "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_export_refs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "project_export_refs_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_export_refs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_export_refs_export_id_fkey" FOREIGN KEY ("export_id") REFERENCES "exports"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "projects_user_id_updated_at_idx" ON "projects"("user_id", "updated_at" DESC);
CREATE INDEX "projects_user_id_status_updated_at_idx" ON "projects"("user_id", "status", "updated_at" DESC);
CREATE INDEX "projects_user_id_archived_at_idx" ON "projects"("user_id", "archived_at");

CREATE INDEX "project_recordings_project_id_created_at_idx" ON "project_recordings"("project_id", "created_at" DESC);
CREATE INDEX "project_recordings_user_id_created_at_idx" ON "project_recordings"("user_id", "created_at" DESC);
CREATE INDEX "project_recordings_recording_id_idx" ON "project_recordings"("recording_id");

CREATE INDEX "project_export_refs_project_id_created_at_idx" ON "project_export_refs"("project_id", "created_at" DESC);
CREATE INDEX "project_export_refs_user_id_created_at_idx" ON "project_export_refs"("user_id", "created_at" DESC);
CREATE INDEX "project_export_refs_export_id_idx" ON "project_export_refs"("export_id");

-- RLS guard: Studio connects as a direct Postgres role; these tables must not
-- be exposed through Supabase Data APIs.
ALTER TABLE "public"."projects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."project_recordings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."project_export_refs" ENABLE ROW LEVEL SECURITY;
