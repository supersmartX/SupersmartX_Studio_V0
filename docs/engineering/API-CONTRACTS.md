# API Contracts — SupersmartX Studio

> Every contract below is **derived strictly from the
> implementation** in `src/app/api/**/route.ts` and `src/proxy.ts`.
> Where the code and other documents disagree, the code wins.
> Never document secret values; only variable names.

## Global conventions (apply to every route)

| Concern | Rule |
| ------- | ---- |
| Request gate | `src/proxy.ts` (the Next 16 proxy that replaced `middleware.ts`) handles `/api/*`. Every API request must carry a valid session JWT **with a user id**; missing/invalid → `401` before the route runs. `x-request-id` is stamped on every response. |
| Public routes (skip JWT gate only) | `proxy.ts` `PUBLIC_API_ROUTES` (prefix match): `/api/auth/*`, `/api/health`, `/api/observe/client-error`, `/api/internal/paddle/worker`, `/api/export-jobs/cleanup`. `EXACT_PUBLIC_API_ROUTES` (exact match): `/api/paddle/webhook`, `/api/paddle/pricing`. Routes still enforce their own checks (session, secret, signature, validation). |
| CSP + nonce | `proxy.ts` mints a per-document nonce in production and sets `Content-Security-Policy` from `src/lib/csp.ts` (the single policy authority); `/pay` additionally allows Paddle's CDN, API hosts and frame. Development serves no CSP. |
| Auth tier inside routes | Session routes call `auth()` and require `session.user.id`; then `findUserById` re-reads the user from DB (JWT is never trusted for plan state). |
| Owner check | All export/job/record lookups are `find…ByIdAndUser(id, userId)` — SQL `WHERE user_id = ?`. A foreign id is answered `404` (never `403`) so existence is not revealed. |
| Error shape | `{ "error": string }` with a status code. `429` responses carry `Retry-After` (seconds). Payment routes also carry `x-request-id`. |
| Rate limiter | `src/lib/rate-limit.ts`: `rateLimitDistributed` (`rate_limit_buckets` — used for login and media presigns) and the in-memory per-process path for the rest. Keyed per user id or per IP (last `x-forwarded-for` entry). The in-memory path does not span serverless instances — a documented limitation, not a guarantee. |
| Idempotency | See per-route `IDEMPOTENCY` line. General model: replay-safe completion echoes, atomic single-use tokens, atomic webhook claims. |
| Server authority | Client inputs (`platformId`, `outputWidth/Height`, `duration`, `fileSize`, `hasAudio`, `crop`, `progress`, `status`) are claims to validate, never authorities. The DB row, the R2 object, and `getEntitlements()` decide. |

---

## 1. Authentication & session

### `GET /api/auth/session`
- **AUTH**: public at middleware; NextAuth handler resolves cookie session.
- **INPUT**: session cookie. **SERVER VALIDATION**: JWT signature + session version.
- **OWNER CHECK**: n/a. **DB/R2 EFFECT**: reads session record (edge JWT — no DB hit for JWT strategy).
- **SUCCESS**: `200` session object (or `{}` when anonymous).
- **FAILURES**: none beyond NextAuth defaults. **RATE LIMIT**: none. **IDEMPOTENCY**: read-only.

### `/api/auth/[...nextauth]` — `GET`, `POST`
- **AUTH**: public at middleware (login/callback flow).
- **INPUT**: credentials (login POST), OAuth callback params.
- **SERVER VALIDATION**: NextAuth credentials provider; `src/auth.ts` refuses to start in production without `AUTH_SECRET`/`NEXTAUTH_SECRET` (≥32 chars).
- **OWNER CHECK**: user looked up by email; password hash compared with scrypt.
- **DB/R2 EFFECT**: reads `users`; writes nothing on GET.
- **SUCCESS**: `200` session/redirect per NextAuth.
- **FAILURES**: `401` invalid credentials. **RATE LIMIT**: `POST` wrapped — 10 attempts / 15 min per IP (last XFF entry), else `429` + `Retry-After`.
- **IDEMPOTENCY**: n/a (login is stateless per attempt).

### `POST /api/auth/forgot-password`
- **AUTH**: public; IP rate limit is the abuse control.
- **INPUT**: `{ email }`.
- **SERVER VALIDATION**: regex `^[^\s@]+@[^\s@]+\.[^\s@]+$`; unknown address still returns success (anti-enumeration).
- **OWNER CHECK**: n/a.
- **DB/R2 EFFECT**: writes `reset_tokens` row (SHA-256 of a 32-byte random token, 1-hour expiry, replaces prior token); sends email via Resend (best-effort; failures logged, response unchanged).
- **SUCCESS**: `200 { ok: true }` — identical body whether or not the account exists (enumeration oracle closed).
- **FAILURES**: `400` invalid email; `429` rate limit; `500` only on malformed request.
- **RATE LIMIT**: 3 / min per IP (last XFF entry). **IDEMPOTENCY**: last-token-wins replacement.

### `POST /api/auth/reset-password`
- **AUTH**: public; IP rate limit.
- **INPUT**: `{ token, password }`.
- **SERVER VALIDATION**: `validatePassword(password)`; token hashed SHA-256 and consumed atomically (`consumeResetToken` — single use, expires 1 h).
- **OWNER CHECK**: token → email record.
- **DB/R2 EFFECT**: deletes/consumes `reset_tokens` row; updates `users.password_hash` (hashed by `updateUserPassword`).
- **SUCCESS**: `200 { ok: true }`.
- **FAILURES**: `400` missing fields / weak password / invalid-or-expired token / user gone; `500` malformed request.
- **RATE LIMIT**: 5 / min per IP. **IDEMPOTENCY**: token is single-use — replay returns `400`.

---

## 2. Payments (Paddle)

Live checkout and cancellation mutations are disabled in code. The implemented checkout and cancellation adapters accept only an explicitly selected sandbox environment. Production Paddle products, price mappings, credentials, database migration, and end-to-end sandbox evidence are still prerequisites; this document does not imply production readiness.

### `POST /api/paddle/quote`
- **AUTH**: authenticated user session.
- **INPUT**: `{ period: 'monthly' | 'yearly' }`.
- **SERVER VALIDATION**: rejects other periods; resolves plan, amount, and currency only from the sandbox environment mapping. Missing configuration → `503`.
- **SUCCESS**: `200` with the quote, renewal disclosure, consent text, version, and `liveCheckoutDisabled: true`. `Cache-Control: no-store`.
- **FAILURES**: `400` invalid period; `401` no session; `413` oversized request (8 KiB); `429` per-account rate limit (60/h) with `Retry-After`; `503` disabled or unconfigured.

### `GET /api/paddle/pricing`
- **AUTH**: **public (exact allowlist)** — unauthenticated visitors must see the same amount they will be charged; the response carries no customer or configuration data.
- **INPUT**: none (the trusted country header is read server-side; the client country is a dev-only fallback).
- **SERVER VALIDATION**: resolves the regional price table for the detected region.
- **DB/R2 EFFECT**: read-only; no database write.
- **SUCCESS**: `200 { currency, creatorMonthly, creatorYearly, ... }` — the amounts the landing page and checkout sheet quote. `Cache-Control` is region-aware.
- **FAILURES**: `503 { error: 'Pricing is temporarily unavailable' }` with `Cache-Control: no-store` when pricing cannot be resolved (fail closed — never a guessed amount).
- **RATE LIMIT**: none. **IDEMPOTENCY**: read-only.

### `GET /api/paddle/activation?reservationId=…&transactionId=…`
- **AUTH**: session.
- **INPUT**: `reservationId`, `transactionId` query params.
- **SERVER VALIDATION**: Paddle must be configured (`503`); both params required (`400 Checkout correlation is required`); reservation must exist and belong to the caller (`404`); a reservation already bound to a different transaction is `409 Checkout transaction correlation mismatch`; the provider transaction must attribute to that reservation (`409 Checkout transaction attribution mismatch`).
- **OWNER CHECK**: `reservation.userId === session.user.id`.
- **DB/R2 EFFECT**: read-only against Paddle; entitlement is still applied only by the webhook worker.
- **SUCCESS**: `200 { status, orderId, … }` describing the observed provider state.
- **FAILURES**: `400`, `401`, `403` expired plan, `404`, `409`, `503` (unconfigured, or `{ status: 'pending' }` when the provider read is inconclusive — `Cache-Control: no-store`).
- **RATE LIMIT**: bounded. **IDEMPOTENCY**: read-only; a client callback can never activate a plan.
### `POST /api/paddle/checkout`
- **AUTH**: authenticated user session.
- **INPUT**: exact current `CheckoutRequest` (plan, period, amount, currency, consent version 2, signed quote token, SHA-256 consent hash). Version 1 exists only for stored historical records, not new HTTP checkout.
- **SERVER VALIDATION**: checks the signed quote and country, consent hash, configured Paddle price, fulfilment readiness, request size and per-user rate limit. Regional INR pricing is permitted only by the configured India override. Rejects live checkout.
- **DECISION ORDER**: an active/past-due subscription prevents a second enrollment; otherwise the service reconciles the open reservation with Paddle. Draft/ready transactions resume the same checkout. Paid/completed transactions enqueue authoritative reconciliation and wait for entitlement. An unlinked reservation expires only after a bounded provider search proves no transaction exists. Ambiguous/provider-unavailable states stay recoverable and never trigger a duplicate charge.
- **DB EFFECT**: preserves legacy entitlement before reserving. Reservation and consent metadata correlate checkout to the user. Uncertain provider outcomes retain a recovery key. Repeat submission resumes the existing transaction instead of creating another.
- **SUCCESS**: `200 { reservationId, providerOperationId, transactionId, checkoutUrl, resumed? }`, on the configured HTTPS merchant payment page only. `_ptxn` is the transaction ID; other hosts, paths, credentials or fragments are rejected.
- **ACTIVE SUBSCRIPTION**: `409 { state: 'active_subscription' | 'payment_action_required', subscription: { plan, status, nextChargeAt, paidThroughAt, cancelAtPeriodEnd } }`. UI shows current plan and billing/access date; payment recovery is routed to the account menu.
- **FAILURES**: `400` malformed consent/field bounds; `401` no session; `409` quote mismatch, active plan or unresolved provider outcome; `413` oversized request; `429` per-user rate limit; `503` disabled/unconfigured/non-sandbox/provider uncertainty; `500` reservation persistence failure.

### `GET /api/paddle/checkout/status?reservationId=...`
- **AUTH**: authenticated user session; reservation must belong to the caller.
- **RECOVERY**: re-reads a known transaction or searches a bounded recent Paddle transaction window for exact reservation/user/plan/consent metadata. Multiple matches or provider outages stay unresolved for safe recovery.
- **RESUME**: returns the configured merchant payment page for an attributed `draft` or `ready` transaction, reusing the same transaction ID.
- **PAID**: durably enqueues reconciliation and triggers the worker after the response. Entitlement is granted only after the worker re-fetches authoritative payment data; redirects never grant access.
- **RETRY**: releases only provider-confirmed terminal attempts; ambiguous or potentially payable transactions stay pending to prevent duplicate subscriptions.

### `GET /api/paddle/billing`
- **AUTH**: authenticated user session.
- **SUCCESS**: `{ account, transactions }` from server-owned Paddle snapshots; transactions are limited to the caller and the latest 50 rows. The account includes status, paid-through/next-charge/cancellation dates. A provider-verified management URL is available for payment recovery on a past-due subscription. `Cache-Control: no-store`.

### `POST /api/paddle/cancel`
- **AUTH**: authenticated user session.
- **EFFECT**: records a durable cancellation operation before calling Paddle's documented `subscriptions.cancel(..., { effectiveFrom: 'next_billing_period' })`. Live environment mutations are rejected. Cancellation preserves paid-through coverage.
- **SUCCESS**: `200 { status: 'cancellation_requested', paidThroughAt }`; repeat requests are idempotent while cancellation is scheduled.
- **UNCERTAIN**: `503` with an operation ID and a no-retry instruction; unresolved operations block a second cancellation request until webhook reconciliation.
- **FAILURES**: `401` no session; `404` no Paddle subscription; `429` per-account rate limit (10/h) with `Retry-After`; `503` disabled or live environment.

### `POST /api/paddle/webhook`
- **AUTH**: public route; verifies the raw request body through the official SDK `webhooks.unmarshal(raw, secret, signature)` using `PADDLE_WEBHOOK_SECRET` and `PADDLE_ENVIRONMENT`.
- **BODY LIMIT**: 1 MiB, enforced while reading the request stream.
- **DB EFFECT**: inserts the verified event into the durable inbox before responding. No entitlement or snapshot mutation is performed in the request handler.
- **SUCCESS**: `202 { status: 'accepted', duplicate: false }` after a durable insert; `200` for an already-inbox event. Database errors → `503` so Paddle retries.

### `GET /api/internal/paddle/worker`
- **AUTH**: Vercel Cron bearer token checked against `CRON_SECRET` with a constant-time comparison. No user session.
- **SCHEDULING**: each first-time durable webhook receipt triggers the worker after the response is sent, with one retry on connection failure. The once-daily cron is a recovery sweep. Each invocation drains pending events in a bounded loop with renewable lease tokens; expired leases can be reclaimed, and stale workers cannot commit after a newer lease.
- **EVENT HANDLING**: re-reads paid transactions and subscriptions through the Paddle SDK; validates price, currency, account/customer/subscription ownership, reservation consent, provider billing periods, and exact undiscounted/untaxed totals. A provider transaction ID and transaction ledger claim prevent duplicate entitlement grants. Subscription activation alone never grants access. Missing webhook timestamps are rejected; out-of-order account-state events are guarded by Paddle `occurredAt`.
- **RENEWAL/CANCELLATION/FAILURE**: paid periods come from the authoritative Paddle transaction/subscription period fields; failed-payment events only change billing status; subscription state updates do not extend paid-through coverage; cancellation at period end preserves paid-through coverage.
- **REFUND/DISPUTE**: adjustment records are re-read from Paddle and attributed to their exact transaction. Partial refunds/disputes are persisted with amount and currency but do not revoke a whole term. Approved full refunds/chargebacks recompute coverage from remaining paid transaction periods plus preserved legacy coverage.
- **RETRY/REVIEW**: transient failures use backoff and an expiring lease; repeated failures enter `review` after the bounded retry limit. Invalid attribution or incomplete provider data are retained in `review` for operator action; unsupported event types are acknowledged as ignored.

### Payment idempotency
- Webhook event IDs are persisted with unique-key deduplication before acknowledgement.
- Provider transactions have a separate unique ID and an atomic `entitlementGrantedAt` claim, preventing two different events for one transaction from granting twice.
- Enrollment and cancellation mutations persist local state before provider calls. Unknown remote outcomes remain pending/uncertain and block blind retries.
- Production SQL behavior and external event shapes still require disposable PostgreSQL and Paddle sandbox verification.

---

## 3. Export jobs (create / progress / poll / cleanup)

### `POST /api/export-jobs`
- **AUTH**: session.
- **INPUT**: `{ config: { platformId, outputWidth, outputHeight } }`.
- **SERVER VALIDATION**: platform must be in `LAUNCH_PLATFORM_PRESETS` (`custom` rejected `400` — no preset, no authoritative dimensions); dimensions must be **exactly** `clampResolution(preset, plan.maxResolution)` — a mismatch is `400`, never re-clamped silently; numeric range 1–7680 × 1–4320.
- **OWNER CHECK**: session user re-read from DB; `isPlanActive` (expired → `403`).
- **DB/R2 EFFECT**: inserts `export_jobs` row (`pending`, `configJson` = server-validated config); `ensureUserStatsRow` first.
- **SUCCESS**: `201 { jobId }`.
- **FAILURES**: `400` missing/invalid config, unknown platform, dimension mismatch; `401`; `403` plan expired / `canExport` false / non-YouTube platform on Free (`This format requires the Creator plan`); `429` rate limit **or** ≥3 active concurrent jobs; `500`.
- **RATE LIMIT**: 30 / h per user. Concurrency: max 3 active jobs (429).
- **IDEMPOTENCY**: creates a new job per call (client drives reuse via `jobId` on presigned-put).

### `PATCH /api/export-jobs/[id]`
- **AUTH**: session. **Owner**: `findExportJobByIdAndUser` → `404` if foreign.
- **INPUT**: `{ status?, progress?, errorMessage? }` — **only these three fields**; result fields (`resultR2Key`/`resultExportId`/`resultFileSize`) are ignored by construction.
- **SERVER VALIDATION**: transition map — `pending → encoding|failed`, `encoding → uploading|failed`, `uploading → failed`; `completed` deliberately absent (server-only). Same-status writes are progress updates (always allowed). `progress` must be a number 0–100. `errorMessage` truncated to 500 chars, HTML tags stripped.
- **DB/R2 EFFECT**: `updateExportJobStatus` on `export_jobs` (progress/error columns only).
- **SUCCESS**: `200 { ok: true }`.
- **FAILURES**: `400` invalid transition / bad progress; `401`; `404`; `500`.
- **RATE LIMIT**: none (read-mostly progress writes). **IDEMPOTENCY**: same-state writes idempotent; terminal states have no outgoing edges.

### `GET /api/export-jobs/[id]/status`
- **AUTH**: session; owner-scoped `404`.
- **INPUT**: path param. **SERVER VALIDATION**: none beyond ownership.
- **DB/R2 EFFECT**: read-only `export_jobs`.
- **SUCCESS**: `200 { id, status, progress, resultR2Key, resultExportId, resultFileSize, errorMessage, createdAt, startedAt, completedAt }`.
- **FAILURES**: `401`, `404`, `500`. **RATE LIMIT**: none. **IDEMPOTENCY**: read-only.

### `GET|POST /api/export-jobs/cleanup`
- **AUTH**: **public route** — secret-gated. Header `x-cleanup-secret` **or** `Authorization: Bearer` (Vercel cron sends `$CRON_SECRET`). Compared with `CLEANUP_SECRET` (falling back to `CRON_SECRET` when `CLEANUP_SECRET` is unset) using `crypto.timingSafeEqual` (length-checked). Missing secret or no expected secret configured → `401` (fail closed).
- **INPUT**: none.
- **SERVER VALIDATION**: constant-time secret compare only.
- **DB/R2 EFFECT**: lists jobs older than 30 days (excluding completed jobs and any key an `exports` row still references), deletes their R2 staging objects (best-effort), then deletes the `export_jobs` rows. `exports.job_id` is `ON DELETE SET NULL` — completed library entries survive.
- **SUCCESS**: `200 { deleted, r2Cleaned }`.
- **FAILURES**: `401` bad/missing secret; `500` sweep failure.
- **RATE LIMIT**: none (secret-gated). **IDEMPOTENCY**: idempotent sweep — re-running finds nothing.
- **SCHEDULE**: `vercel.json` cron `0 2 * * *` (02:00 UTC daily) → `GET`.

---

## 4. Export artifacts (upload → complete)

### `POST /api/exports/presigned-put`
- **AUTH**: session. **Free is rejected before any storage logic** — `403 "Free plan uses local export"` (a plan property, resolved before R2 configuration checks).
- **INPUT**: `{ platformId, duration?, crop?, hasAudio?, sizeBytes?, jobId? }`.
- **SERVER VALIDATION**: platform in launch matrix (`custom` → `400`); `duration` ≤ plan `maxDurationSeconds` (Free: 600 s) and ≤ `MAX_EXPORT_DURATION_SECONDS` (claim-based UX pre-check; the **authoritative** check is server-verified byte size in `complete`); `sizeBytes` (when present) must be a positive finite number (`400`) and ≤ `MAX_EXPORT_SIZE_BYTES` (`413` — a claim-based pre-check so no bandwidth is spent on an artifact that cannot be accepted); crop requires `canCrop` (Free → `403`); dimensions = clamped preset (never client input); optional `jobId` must be an owned, non-terminal job (`409` otherwise); `hasAudio` normalised into the job config as the encoder's ground-truth claim.
- **OWNER CHECK**: session user from DB; existing job by id+user.
- **DB/R2 EFFECT**: creates or reuses `export_jobs` row; writes `staging_r2_key` atomically (`setExportJobStagingKey` → `409` if lost the race). Multipart branch additionally creates an R2 multipart session on the pinned staging key.
- **SUCCESS (single-PUT, ≤ 32 MB or absent/older-client `sizeBytes`)**: `200 { jobId, key, uploadUrl, expiresIn: 900, outputWidth, outputHeight }` — presigned PUT, content-type `video/mp4`, 15-minute TTL.
- **SUCCESS (multipart, claimed size > `MULTIPART_THRESHOLD_BYTES` = 32 MB)**: `200 { jobId, key, outputWidth, outputHeight, multipart: { uploadId, partSize: 8 MB, partCount, partUrls[], expiresIn: 21600 } }` — one presigned PUT URL per part (6-hour TTL), all signed against the SAME server-pinned staging key. The `sizeBytes` claim is a routing hint, never a security control: the authoritative size check stays in `complete`.
- **FAILURES**: `400` missing/invalid platform, job, or `sizeBytes`; `401`; `403` plan expired / upgrade / Free / duration / crop / resolution; `409` job not available (terminal, or staging key race); `413` claimed size above the export cap; `429` rate limit or ≥3 concurrent; `503` R2 unconfigured; `500` (multipart session creation failure leaves the job retryable — re-presign reuses it).
- **RATE LIMIT**: 10 / h per user (throttled **before** DB lookup on purpose).
- **IDEMPOTENCY**: `staging_r2_key` write is atomic single-key — second concurrent issuance for the same job loses → `409`.

### `POST /api/exports/abort` (multipart cleanup)
- **AUTH**: session. Mirrors `media-assets/abort`, scoped to the export staging prefix.
- **INPUT**: `{ r2Key, uploadId }` (bounded 4 KiB body) — `r2Key` must start with `staging/{uid}/` and be ≤ 512 chars (`400 Invalid r2Key` otherwise); `uploadId` 1–256 chars (`400 Invalid uploadId`).
- **DB/R2 EFFECT**: `abortMultipartUpload` on the caller's own staging key. Client-side this is best-effort: `uploadCreatorExportToR2` swallows abort failures so cleanup never masks the real upload error. A session already completed/aborted answers `500` (NoSuchUpload) — harmless for the client, which ignores the result.
- **FAILURES**: `400` invalid r2Key/uploadId/JSON; `401`; `413` body > 4 KiB; `429` rate limit; `500` R2 unconfigured or R2 error (incl. unknown uploadId).
- **RATE LIMIT**: 30 / h per user (`export-abort:` key).
- **IDEMPOTENCY**: aborting an already-completed or already-aborted session succeeds — safe to call from retry/cancel paths.

### `POST /api/exports/complete` — the Phase 3 authority
- **AUTH**: session; owner-scoped job.
- **INPUT**: `{ jobId, key, fileSize, mimeType, platformId, outputWidth, outputHeight, duration?, hasAudio?, uploadId? }` — all client claims. `uploadId` (present only for multipart uploads) is forwarded by the client from the presign response; it is never persisted and never trusted as a part list.
- **SERVER VALIDATION** (in execution order):
  1. Required fields; `fileSize > MAX_EXPORT_SIZE_BYTES` → `413`; `mimeType` (if present) must be `video/mp4` → `400`.
  2. Job exists and is owned (`400` invalid job).
  3. **Replay echo**: a completed job whose staging key matches returns `200 { exportId, r2Key }` — but only after verifying the referenced `exports` row is really owned by this user (tampered/legacy `resultExportId` → `409`). Completed-without-match → `409`; failed → `409`.
  4. **Key binding**: `key` must equal the job's server-pinned `staging_r2_key` (`403 Key mismatch`) and live under the caller's own `staging/{uid}/` prefix (`403 Invalid key`) — cross-user keys and already-final objects never pass.
  5. Platform must be in the launch matrix; must not be locked for the plan (Free → `403`); must equal the **job config's** platform (`400 Platform mismatch`); `outputWidth/Height` must equal `clampResolution(preset, plan)` exactly (`400`).
  5b. **Multipart assembly (M1)** — when `uploadId` is present: validated (1–256 chars → `400`), then the parts R2 actually holds are listed server-side (`listMultipartParts`) and assembled at the SAME pinned staging key (`completeMultipartUpload`). Browsers cannot read part ETags, so the client never supplies a part list. An assembly attempt that throws falls through to the HEAD in step 6 instead of failing: the most common cause is a retry after the parts were already assembled (e.g. a `502` during finalization), where the assembled staging object is exactly what the retry must find. A genuinely missing object fails at the HEAD with `400 Object not found, upload first`. Zero listed parts → `400 Uploaded parts could not be assembled`.
  6. **Server-side object inspection** (`headObject`): object must exist with size > 0 (`400`); size ≤ `MAX_EXPORT_SIZE_BYTES` else staging object **deleted** and `413`; client `fileSize` disagreement (>1 KiB) only logged — server size wins; content-type must be `video/mp4`/`application/mp4` else staging deleted + `400`; missing eTag → `503`.
  7. **Phase 3 artifact verification** — `collectMp4Metadata` walks the stored object with **bounded ranged reads pinned to the eTag** (16 KiB head, 8-byte box headers, moov box; mdat payload up to 2 GiB is **never** buffered), then `verifyExportArtifact` checks structure (`ftyp`/`moov`/`mdat`/video track), dimensions, duration (tolerance vs claimed/job duration), audio expectation (`hasAudio` claim from the encoder's probe), and size. Failure → staging object deleted, `400` with a described failure (job stays `uploading`, so corrected re-upload + complete can retry). Reader/IO errors are **not** caught here: they surface as retryable `500` with the staging object intact (they are not evidence against the artifact).
  8. **Finalization claim**: `claimExportJobFinalization` (atomic token). Losing the race → `409` unless the winner already completed (then echo).
  9. **R2 finalize**: copy staging → `exports/{uid}/{jobId}.mp4`, re-`headObject` the final object — size and content-type must match exactly, else final object deleted, claim released, `502`.
  10. **Quotas (all atomic, all reverted on any later failure)**: daily recording allowance (Free 600 s/day, charge = `max(client claim, floor from verified bytes)` at a generous ceiling bitrate — `403` when exhausted, objects deleted); monthly export count (`403` when exceeded); upload count + storage bytes (`403` with reason). Creator: allowances are `null` → no charge.
  11. **`atomicFinalizeExport`**: writes `exports` row + job `completed` + result fields in one transaction guarded by the token. `claim_lost` → quotas reverted, final object deleted, `409` (or replay echo).
  12. Staging object deleted (best-effort; staging key retained on the job so cleanup can retry).
- **DB/R2 EFFECT**: `export_jobs` (claim → completed + result columns), `exports` insert, `user_stats`/`daily_recording_seconds`/`monthly_export_counts` counters, R2 copy + deletes. Every failure path reverts the quotas it consumed and deletes created objects.
- **SUCCESS**: `200 { exportId, r2Key }`.
- **FAILURES**: `400` missing/invalid fields, invalid job/platform/dimensions, key issues are `403`, artifact verification failure, object missing/empty, bad content-type; `401`; `403` plan/campaign/quota/key; `409` concurrent finalization / already completed / failed / replay-without-owned-row; `413` oversize (client claim or verified object); `429` rate limit; `502` finalized-object verification failed; `503` R2/eTag; `500` IO (staging kept — retryable).
- **RATE LIMIT**: 30 / h per user.
- **IDEMPOTENCY**: full replay echo for completed jobs (verified ownership), atomic finalization token, atomic quota reverts — a duplicate completion is either a harmless echo or a `409`, never a double charge. **The server is the final authority: it verifies the actual bytes before any claim, quota, or DB write exists.** Multipart adds one wrinkle: a completion that fails during finalization after assembly can be retried — the retry's ListParts returns zero parts (session consumed), the assembly step falls through, and the HEAD finds the already-assembled staging object.

---

## 5. Exports (library records)

### `GET /api/exports`
- **AUTH**: session. **INPUT**: none. **SERVER VALIDATION**: none beyond session.
- **DB/R2 EFFECT**: `SELECT … FROM exports WHERE user_id = ? ORDER BY created_at DESC LIMIT 100` (read-only).
- **SUCCESS**: `200 { exports: [ { id, r2Key, platform, outputWidth, outputHeight, fileSize, mimeType, status, createdAt, jobId } ] }`.
- **FAILURES**: `401`, `500`. **RATE LIMIT**: none. **IDEMPOTENCY**: read-only.

### `GET /api/exports/[id]`
- **AUTH**: session; owner-scoped lookup → `404`.
- **INPUT**: path param. **SERVER VALIDATION**: none.
- **DB/R2 EFFECT**: read-only. **SUCCESS**: `200 { export }`.
- **FAILURES**: `401`, `404`, `500`. **RATE LIMIT**: none. **IDEMPOTENCY**: read-only.

### `DELETE /api/exports/[id]`
- **AUTH**: session; owner-scoped `404`.
- **INPUT**: path param.
- **SERVER VALIDATION**: R2 delete skipped for `local/` keys (no object exists); R2 failure is logged and non-fatal — the DB row is still removed (documented behaviour, see findings on deletion ordering).
- **DB/R2 EFFECT**: deletes R2 object (best-effort) → `DELETE FROM exports WHERE id = ? AND user_id = ?` → decrements `user_stats.storage_bytes` (floored at 0).
- **SUCCESS**: `200 { success: true }`.
- **FAILURES**: `401`, `404`, `429`, `500`. **RATE LIMIT**: 30 / h per user. **IDEMPOTENCY**: second delete → `404` (row gone).

### `GET /api/exports/[id]/preview`
- **AUTH**: session; owner-scoped `404`.
- **INPUT**: path param.
- **SERVER VALIDATION**: plan must be active (`403`); `canDownload` (`403`); export must be `completed` (`404`); key must be a finished object under the caller's own `exports/{uid}/` prefix — `local/`, `staging/`, and foreign keys answer `404` like a missing export; R2 configured (`503`).
- **DB/R2 EFFECT**: read-only; returns a signed GET URL (TTL 3600 s).
- **SUCCESS**: `200 { url, expiresIn: 3600 }`.
- **FAILURES**: `401`; `403` expired plan / no download right; `404` missing/not ready/foreign key; `429` rate limit; `503` R2; `500`.
- **RATE LIMIT**: 30 / h per user. **IDEMPOTENCY**: read-only.

### `GET /api/download`
- **AUTH**: session.
- **INPUT**: query `exportId`.
- **SERVER VALIDATION**: `exportId` without `..`/`%2e%2e` (`400`); plan active (`403`); `canDownload` (`403`); export exists, owned (`404`), and `completed` (`404`); key must be a finished object under the caller's own `exports/{uid}/` prefix — `local/`, `staging/`, and foreign keys answer `404` shaped exactly like a missing export (no cross-user existence leak); R2 configured (`503`).
- **DB/R2 EFFECT**: `ensureUserStatsRow`; **signs the URL first** (Phase 2.11 — an R2 failure must not burn a limited-plan credit; the URL is discarded if a later check denies), then `atomicIncrementDownloadCount` against `maxDownloads` (`403` when the limit is hit — no credit consumed), else best-effort counter increment for unlimited plans.
- **SUCCESS**: `200 { url, expiresIn }` (`R2_SIGNED_URL_TTL_SECONDS`, default 3600).
- **FAILURES**: `400` bad param; `401` no session/user; `403` expired plan / no download right / limit reached; `404` missing/completed/local/foreign key; `429`; `503` R2; `500`.
- **RATE LIMIT**: 30 / h per user. **IDEMPOTENCY**: read-ish; each successful call consumes at most one credit.

> Ordering nuance (documented here rather than rewriting `AUTHORIZATION.md`'s
> ladder): the implementation signs **before** consuming the quota credit, while
> the AUTHORIZATION.md ladder reads "quota consume → signed URL". The security
> property is identical — an unsigned URL is never returned on denial — but the
> sequence is sign → consume → return.

---

## 5b. Projects, compositions, recordings and media assets

Every route in this group is owner-scoped: a foreign resource id answers `404`
(never `403`), so existence is not revealed. Request bodies are bounded
(`readBoundedBody`) and oversized bodies are `413`.

### `GET /api/projects`
- **AUTH**: session. **INPUT**: query `status` (`parseProjectStatus`, default `all`), `limit` (default 50).
- **DB/R2 EFFECT**: read-only; `SELECT` the caller's projects by status/limit.
- **SUCCESS**: `200 { projects: [...] }`. **FAILURES**: `401`, `500`. **RATE LIMIT**: none. **IDEMPOTENCY**: read-only.

### `POST /api/projects`
- **AUTH**: session. **INPUT**: `{ name, description?, kind?, status?, metadata? }` (body ≤ 32 KiB).
- **SERVER VALIDATION**: `name` required and non-blank (`400 Project name is required`); `status` normalised via `parseProjectStatus`; `metadata` must be a plain object.
- **DB/R2 EFFECT**: inserts a `projects` row for the caller.
- **SUCCESS**: `201 { project }`. **FAILURES**: `400`, `401`, `413`, `500`. **RATE LIMIT**: none. **IDEMPOTENCY**: a new project per call.

### `GET /api/projects/[id]`
- **AUTH**: session; owner-scoped `404 Not found`. **DB/R2 EFFECT**: read-only, plus a best-effort `touchProjectOpened` (last-opened marker).
- **SUCCESS**: `200 { project: { …, lastOpenedAt } }`. **FAILURES**: `401`, `404`, `500`. **IDEMPOTENCY**: read-only.

### `PATCH /api/projects/[id]`
- **AUTH**: session; owner-scoped. **INPUT**: partial project fields (body ≤ 64 KiB); `status` via `parseProjectStatus`.
- **DB/R2 EFFECT**: updates the caller's project row. **SUCCESS**: `200 { project }`.
- **FAILURES**: `400`, `401`, `404`, `413`, `500`. **IDEMPOTENCY**: last-write-wins update.

### `DELETE /api/projects/[id]`
- **AUTH**: session; owner-scoped. **DB/R2 EFFECT**: `deleteProjectForUser` removes the project and cascades its recordings, export refs and composition.
- **SUCCESS**: `200`. **FAILURES**: `401`, `404`, `500`. **IDEMPOTENCY**: second delete → `404`.

### `POST /api/projects/[id]/duplicate`
- **AUTH**: session; owner-scoped. **INPUT**: none. **DB/R2 EFFECT**: copies the caller's project (and its composition) into a new project row.
- **SUCCESS**: `201 { project }`. **FAILURES**: `401`, `404`, `500`. **IDEMPOTENCY**: a new copy per call.

### `GET|PUT|DELETE /api/projects/[id]/compositions`
- **AUTH**: session; owner-scoped. **INPUT**: the editor canvas document (`PUT`, body ≤ 256 KiB — larger than the 16–32 KiB used elsewhere because a composition carries media, captions and overlays).
- **DB/R2 EFFECT**: `GET` reads, `PUT` upserts, `DELETE` removes the `project_compositions` row.
- **SUCCESS**: `200 { ok: true, composition }` (GET), `200 { ok: true }` (PUT/DELETE).
- **FAILURES**: `400` invalid JSON, `401`, `404` (`{ ok: false, reason: 'not_found' }` for a missing or unowned project — a normal client state, not a server error), `413`, `500`.
- **IDEMPOTENCY**: `PUT` is an idempotent upsert; `DELETE` of a missing row is `404`.

### `POST /api/projects/[id]/recordings`
- **AUTH**: session; owner-scoped. **INPUT**: `{ recordingId?, r2Key?, name?, sourceType?, durationSeconds?, fileSizeBytes?, mimeType?, metadata? }` (body ≤ 32 KiB).
- **SERVER VALIDATION**: an `r2Key` must live under the caller's own `recordings/{uid}/` prefix (`INVALID_RECORDING_R2_KEY` → `400`); numeric fields are used only when numbers.
- **DB/R2 EFFECT**: inserts a `project_recordings` row (`file_size` is `BigInt`).
- **SUCCESS**: `201 { recording }`. **FAILURES**: `400`, `401`, `404`, `413`, `500`. **IDEMPOTENCY**: new row per call.

### `GET|PATCH|DELETE /api/projects/[id]/recordings/[recordingId]`
- **AUTH**: session; owner-scoped on both the project and the recording (`404`).
- **DB/R2 EFFECT**: read / update metadata / delete the `project_recordings` row (the R2 object is left to the cleanup sweep).
- **SUCCESS**: `200 { recording }` (GET/PATCH), `200` (DELETE). **FAILURES**: `400`, `401`, `404`, `413`, `500`.

### `GET|POST|DELETE /api/projects/[id]/media-assets`
- **AUTH**: session; owner-scoped. **INPUT** (`POST`): `{ assetId }` (body ≤ 16 KiB); `DELETE` detaches.
- **DB/R2 EFFECT**: lists, attaches or detaches rows in `project_media_assets`.
- **SUCCESS**: `200 { assets }`. **FAILURES**: `400`, `401`, `404`, `413`, `500`. **IDEMPOTENCY**: attaching twice is a no-op.

### `DELETE /api/projects/[id]/media-assets/[assetId]`
- **AUTH**: session; owner-scoped on the project and on the asset (`404`).
- **DB/R2 EFFECT**: removes the `project_media_assets` link only — the asset itself stays in the library.
- **SUCCESS**: `200 { ok: true }`. **FAILURES**: `401`, `404 Not found`, `500`. **IDEMPOTENCY**: detaching a link that is already gone is `404`.

### `GET /api/media-assets`
- **AUTH**: session. **DB/R2 EFFECT**: read-only; the caller's own `media_assets` rows.
- **SUCCESS**: `200 { assets }`. **FAILURES**: `401`, `500`. **IDEMPOTENCY**: read-only.

### `GET|DELETE /api/media-assets/[id]`
- **AUTH**: session; owner-scoped `404`. **GET** returns the asset with a signed URL (`getMediaAssetWithSignedUrl`).
- **SERVER VALIDATION** (`DELETE`): an asset attached to a project is refused `409` with its `attachments` — detach it first.
- **DB/R2 EFFECT** (`DELETE`): deletes the R2 object and the `media_assets` row.
- **FAILURES**: `401`, `404`, `409`, `503` (R2 unconfigured for the signed URL), `500`.

### `POST /api/media-assets/presign`
- **AUTH**: session. **Free is rejected first** — `403 'Free plan is local-only. Upgrade to Creator to store media in the cloud.'` before any storage or quota answer.
- **INPUT**: `{ fileName, sizeBytes, contentType }` (body ≤ 16 KiB).
- **SERVER VALIDATION**: extension → MIME via `src/lib/media-asset-content-types.ts`; a single asset is capped at 500 MB (`413`); a size above `MULTIPART_THRESHOLD_BYTES` (32 MB) returns multipart part URLs instead of one PUT URL (`MAX_MULTIPART_PARTS` 10 000). The presigned PUT does **not** sign the content type, so the pin is enforced by the HEAD comparison in `complete`.
- **DB/R2 EFFECT**: mints signed URLs on `media/{uid}/…`; the asset row is written only at completion.
- **SUCCESS**: `200 { key, uploadUrl | multipart: { uploadId, partSize, partCount, partUrls }, … }`.
- **FAILURES**: `400`, `401`, `403` (Free or expired plan), `413`, `429`, `503` (R2 unconfigured), `500`.
- **RATE LIMIT**: 60 / h per user (`rateLimitDistributed`, `media-presign:` key).

### `POST /api/media-assets/complete`
- **AUTH**: session; owner-scoped key. **INPUT**: `{ r2Key, sizeBytes, contentType, uploadId? }`.
- **SERVER VALIDATION**: the key must live under `media/{uid}/`; multipart uploads are assembled server-side from the parts R2 actually holds (the client never supplies a part list); the HEAD result is authoritative for size and content type.
- **DB/R2 EFFECT**: inserts the `media_assets` row only after verification.
- **SUCCESS**: `200 { asset }`. **FAILURES**: `400` (missing object / content-type mismatch), `401`, `403`, `413`, `429`, `500` (retryable, object intact).

### `POST /api/media-assets/abort`
- **AUTH**: session. **INPUT**: `{ r2Key, uploadId }` (body ≤ 4 KiB); `r2Key` must start with `media/{uid}/` (`400 Invalid r2Key`), `uploadId` 1–256 chars (`400 Invalid uploadId`).
- **DB/R2 EFFECT**: `abortMultipartUpload`. **SUCCESS**: `200`. **FAILURES**: `400`, `401`, `413`, `429`, `500`.
- **IDEMPOTENCY**: aborting an already-aborted session is safe.

### `POST /api/media-assets/resume`
- **AUTH**: session. **INPUT**: `{ r2Key, uploadId, partCount }` (body ≤ 4 KiB).
- **SERVER VALIDATION**: key prefix and `uploadId` as above; `partCount` must be a number (`400 Invalid partCount`); the session must still exist (`404 'Upload session not found or expired'`).
- **DB/R2 EFFECT**: re-lists the parts R2 holds so an interrupted multipart upload can continue without re-uploading.
- **SUCCESS**: `200 { parts }`. **FAILURES**: `400`, `401`, `403` (Free / expired), `404`, `413`, `429`, `500`.
---

## 6. Account & platform metadata

### `GET /api/user/stats`
- **AUTH**: session. **INPUT**: none.
- **SERVER VALIDATION**: plan read from DB (never the JWT); expired paid plan is reported as `free` for this response.
- **DB/R2 EFFECT**: reads `users` + `user_stats`; read-only.
- **SUCCESS**: `200 { plan, planExpiresAt, planActive, downloads: { used, limit }, uploads: { used, limit }, storage: { usedBytes, limitMB }, entitlements: { canExport, canDownload, canBatchExport, maxResolution, maxDurationSeconds } }`. `plan` is the *effective* plan (`free` once a paid term has ended); `planExpiresAt` is the stored end date (ISO, `null` for an account that never bought a term) and `planActive` says whether a paid term is still running — together they let the UI show "Access until …" or "Creator term ended …" instead of silently dropping the purchase. Every `limit`/`limitMB` field is nullable: `null` means *no quota applies*, not "unlimited uploads". Per F-01 (owner decision 2026-10-07) Free is local/device-only, so `uploads.limit` and `storage.limitMB` are `null` for every customer plan — the stale `3 files / 500 MB` values must never surface again — and `downloads.limit` is `null` because downloads are unlimited on all plans.
- **FAILURES**: `401`, `500`. **RATE LIMIT**: none. **IDEMPOTENCY**: read-only.

### `DELETE /api/user/delete`
- **AUTH**: session (the password gate lives in the client flow, **not** this route — noted as a trust-boundary fact in findings).
- **INPUT**: none.
- **SERVER VALIDATION**: none beyond session + rate limit.
- **DB/R2 EFFECT** (in order): collect R2 keys from `exports` rows (excluding `local/`) **plus** an R2 prefix listing of `exports/{uid}/` for orphans → best-effort R2 deletes (missing = success) → `DELETE` `exports`, `export_jobs`, `monthly_export_counts`, `user_stats`, `pending_orders` for the user → `recordDeletedIdentity(email, sessionVersion + 1)` tombstone — **failure here aborts with `500` and keeps the user row** (fail closed: an unrecorded deletion would leave old sessions usable) → `DELETE users`. Session cookies (`__Secure-` and bare names) cleared on success.
- **SUCCESS**: `200 { success, deletedR2Objects, userDeleted }`.
- **FAILURES**: `401`; `429`; `500` deletion failed (tombstone failure keeps the account).
- **RATE LIMIT**: 5 / h per user.
- **IDEMPOTENCY**: repeat call → `401 User not found` (row gone).
- **Not deleted** (documented in findings): objects under a `recordings/{uid}/` prefix, `reset_tokens`, `daily_recording_seconds`, `order_notifications` rows — no code path writes `recordings/` keys today (`generateRecordingKey` has no caller), so the first is currently moot; the DB rows are orphans by design of this route.

### `GET /api/recordings`
- **AUTH**: session with an active Creator term (DB is authoritative). **INPUT**: none.
- **SERVER VALIDATION**: Creator plan required (`403 Creator plan required` for Free) and the term must not be expired (`403 Plan has expired`) — `isPlanActive` fails closed for a paid plan with no stored expiry. **OWNER CHECK**: prefix listing is hard-bound to `recordings/{userId}/`.
- **DB/R2 EFFECT**: R2 list only (read-only); returns `{ recordings: [] }` when R2 is unconfigured rather than erroring.
- **SUCCESS**: `200 { recordings: [ { key, size, lastModified, recordingId } ] }`.
- **FAILURES**: `401`, `403` not Creator / expired, `500`. **RATE LIMIT**: none. **IDEMPOTENCY**: read-only.

### `POST /api/feedback`
- **AUTH**: session.
- **INPUT**: `{ text }`.
- **SERVER VALIDATION**: non-empty string; `sanitizeFeedback` neutralises `@everyone`/`@here`/mentions, strips `<>\"'` backticks, truncates to 500 chars; Discord webhook must be configured (else `503`).
- **DB/R2 EFFECT**: none in DB/R2; POSTs to `DISCORD_WEBHOOK_URL` (used **only** here).
- **SUCCESS**: `200 { ok: true }`.
- **FAILURES**: `400` missing/invalid after sanitising; `401`; `429`; `503` not configured; `500` Discord send failed.
- **RATE LIMIT**: 3 / h per user. **IDEMPOTENCY**: none (duplicates post twice; rate-limited).

### `GET /api/health`
- **AUTH**: public route; optional session adds detail.
- **INPUT**: none. **SERVER VALIDATION**: runs `ensureMigrated()` + `SELECT 1` on every probe.
- **DB/R2 EFFECT**: read-only (migration check runs per call — noted in findings as a warm-path cost).
- **SUCCESS**: `200 { status: 'healthy', timestamp, version, commit }` (commit = short `VERCEL_GIT_COMMIT_SHA`); authenticated callers additionally get `checks.database` / `checks.r2` (+ `r2_detail`).
- **FAILURES**: `503 { status: 'degraded' }` when the DB check fails.
- **RATE LIMIT**: none. **IDEMPOTENCY**: read-only.

### `POST /api/observe/client-error`
- **AUTH**: public route (middleware allowlist).
- **INPUT**: `{ kind, plan?, duration?, platform?, browser? }`.
- **SERVER VALIDATION**: `kind` must be one of `recording_failed`, `video_playback_failed`, `export_encoder_failed`, `export_failed` (`400` otherwise); every field is truncated server-side; **never logs video blobs, scripts, or URLs** (explicit comment + shape).
- **DB/R2 EFFECT**: structured `logger.warn('client_error', …)` line only.
- **SUCCESS**: `200 { ok: true }`. **FAILURES**: `400` bad kind; `500`.
- **RATE LIMIT**: none (public, unauthenticated — recorded in findings).
- **IDEMPOTENCY**: logging only.

---

## Rate-limit summary

| Route | Limit | Key |
| ----- | ----- | --- |
| `auth/[...nextauth]` POST | 10 / 15 min | IP (last XFF) |
| `auth/forgot-password` | 3 / min | IP (last XFF) |
| `auth/reset-password` | 5 / min | IP (last XFF) |
| `paddle/order` | 5 / min | IP (own map) |
| `paddle/verify` | 30 / min | user |
| `download` | 30 / h | user |
| `export-jobs` POST | 30 / h (+3 concurrent) | user |
| `exports/complete` | 30 / h | user |
| `exports/presigned-put` | 10 / h | user |
| `exports/abort` | 30 / h | user |
| `exports/[id]` DELETE | 30 / h | user |
| `user/delete` | 5 / h | user |
| `feedback` | 3 / h | user |
| All other routes | — | see per-route notes |

## Idempotency model (summary)

| Mechanism | Where | Guarantee |
| --------- | ----- | --------- |
| Replay echo | `exports/complete` | Duplicate completion returns the same `exportId/r2Key` after verifying the row is owned; never double-charges. |
| Finalization token | `exports/complete` | Atomic claim; the loser gets `409` (or the echo), quotas reverted. |
| Staging-key race | `presigned-put` | Atomic single-key write; loser gets `409`. |
| Single-use tokens | `reset-password` | Consumed atomically; replay → `400`. |
| Payment settlement | `paddle/webhook`, `paddle/verify`, reconciler | One transaction: `processed_webhooks` claim + plan write + `pending_orders.fulfilled_at`. Commits all three or none; the unique order id is the mutex. |
| Receipt once | `paddle/verify` | `sendOrderReceiptOnce` after activation. |
| Atomic conditional counters | download/upload/monthly/daily quotas | A denied consume consumes nothing; every later failure in `complete` reverts what was consumed. |
