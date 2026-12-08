# Storage (Cloudflare R2)

Client: `src/lib/r2.ts` over `@aws-sdk/client-s3` with an R2 endpoint. All
four `R2_*` env vars are required; otherwise the routes fail closed with `503`
and the app falls back to local-only export.

## Security posture

- The bucket must be **private** (no public access / custom-domain
  passthrough). The app never constructs public object URLs — downloads go
  through short-lived signed GET URLs issued only after auth, ownership and
  entitlement checks (`/api/download`, `/api/exports/[id]/preview`).
- Keys are owner-namespaced and server-generated, one namespace per artifact:

| Key | Artifact |
| --- | -------- |
| `exports/{userId}/{uuid}.mp4` | Final export |
| `staging/{userId}/{jobId}-staging.mp4` | Upload staging; `complete()` only finalises `staging/` |
| `recordings/{userId}/{uuid}.{webm,mp4}` | Project recording |
| `media/{userId}/{uuid}.{ext}` | Media asset |

- Upload extensions are allowlisted (`webm`, `mp4`) for recordings and by
  `src/lib/media-asset-content-types.ts` for assets. Exports are restricted to
  `video/mp4` with the shared 2048 MiB cap (`export-limits.ts`); a single media
  asset is capped at 500 MB.
- Files above `MULTIPART_THRESHOLD_BYTES` (32 MB, shared with the export path)
  upload as multipart; both pipelines finalise through the same
  HEAD-authoritative verification.
- TTLs: PUT 900 s, GET default 3600 s (`R2_SIGNED_URL_TTL_SECONDS`).
- Rate limits — exports: presign 10/h, complete 30/h, download 30/h, preview
  30/h. Media assets: presign 60/h, complete and abort bounded. All are per
  user via `rateLimitDistributed`.

## Lifecycle & orphans

- Quota-failure paths delete the just-uploaded object and revert counters.
- Account deletion (`DELETE /api/user/delete`) enumerates the user's keys from
  the DB (authoritative) plus the R2 prefix (orphan sweep), deletes objects
  idempotently (missing = success), then deletes DB rows children-first.
- Nightly cleanup (`POST /api/export-jobs/cleanup`) removes jobs older than 30
  days with their R2 objects; linked exports survive via `ON DELETE SET NULL`.

## Scale note

R2 data-plane scales with Cloudflare. App-side limits at scale: the in-memory
rate limiter resets on serverless cold starts (the distributed
`rate_limit_buckets` path is used for login and media presigns; move the rest
there past single-instance traffic), and multipart uploads proxy through
serverless functions (prefer presigned PUT for large files at high
concurrency).
