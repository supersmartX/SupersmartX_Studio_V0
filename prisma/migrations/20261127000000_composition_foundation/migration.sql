-- M4: Composition foundation
-- One saved composition per project. Timeline stores tracks/clips/transitions as JSONB
-- so the composition model can evolve without destructive migrations.

CREATE TABLE IF NOT EXISTS "project_compositions" (
  "id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "name" TEXT NOT NULL DEFAULT 'Main composition',
  "timeline" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "project_compositions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "project_compositions_project_id_fkey"
    FOREIGN KEY ("project_id") REFERENCES "projects"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "project_compositions_project_id_key"
  ON "project_compositions"("project_id");

CREATE INDEX IF NOT EXISTS "idx_project_compositions_user_updated"
  ON "project_compositions"("user_id", "updated_at" DESC);
