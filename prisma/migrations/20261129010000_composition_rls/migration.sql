-- G8 verification follow-up: project_compositions was introduced in
-- 20261127000000 without ENABLE ROW LEVEL SECURITY, unlike every other
-- application table (see project foundation / media asset foundation and the
-- db-rls-coverage acceptance test). Align it with the same convention.

ALTER TABLE "public"."project_compositions" ENABLE ROW LEVEL SECURITY;
