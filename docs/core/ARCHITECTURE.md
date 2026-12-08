# SupersmartX Studio — Architecture

A browser-based creator studio: a voice-activated teleprompter, a camera/
screen recorder, a single-canvas editor with no timeline, a multi-ratio MP4
export pipeline (MediaBunny), Cloudflare R2 storage and Paddle subscriptions.

Next.js 16 App Router, React 19, TypeScript, Tailwind 4.

## Layers

### Frontend — `src/app/` pages, `src/components/`, `src/hooks/`

- **Studio lifecycle**: teleprompter (`useVoiceFollow`, teleprompter clock) →
  record (`useCamera`/`useStudioCamera`/`useScreenCapture`/`useRecorder`) →
  review (canvas review, audio review, mic-mute sync) → edit → export
  (`ExportModal` → `useExportPipeline` → MediaBunny encode → MP4 Blob →
  upload → library).
- **Editor**: one canvas, no timeline. Text, captions, stickers, background and
  audio layers on a fixed composition (`src/lib/editor/`,
  `src/components/editor/`).
- **State ownership**: browser-only state (recording buffer, script snapshots,
  local exports, local projects) lives in IndexedDB (`recording-store`,
  `local-exports-store`, `local-projects-store`); it is never server
  authority — see `../engineering/DATA-OWNERSHIP.md`.
- **App shell**: `src/components/shell/` — `AppShell`, `AppRail`, `AppTopBar`,
  `CommandBar`, `WorkspaceModeSwitcher`. Workspaces are Home, Studio (record),
  Editor, Projects, Library, Exports, Billing and Settings.

### Backend — `src/app/api/` route handlers, `src/proxy.ts`, `src/lib/`

- **API**: 44 route files under `src/app/api/` — auth/session, forgot/reset
  password, Paddle (pricing, quote, checkout, checkout/status, cancel, billing,
  activation, webhook, internal worker), exports (list, by id, preview,
  presigned-put), export jobs (create, list, patch, status, cleanup), media
  assets (presign, complete, abort, resume, list, by id), projects (CRUD,
  duplicate, compositions, recordings, media assets), recordings, download,
  health, observe/client-error, feedback, user stats/delete. Per-route
  contracts: `../engineering/API-CONTRACTS.md`.
- **Request gate**: `src/proxy.ts` (Next 16 proxy, the middleware successor)
  gates `/api/*` — a session JWT with a user id is required; an explicit
  allowlist covers auth, health, webhook, cleanup and the public pricing
  endpoint. It also mints the per-document CSP nonce and stamps
  `x-request-id` on every response. Page-level gating uses
  `requireSession()` in `src/lib/auth-gate.ts`.
- **Auth**: Auth.js (NextAuth v5) credentials + optional Google OAuth;
  `src/auth.ts` (node) and `src/auth.config.ts` (edge-safe) split. Every
  session route re-reads the user from the DB — the plan never comes from the
  JWT (`../security/AUTHENTICATION.md`, `../security/AUTHORIZATION.md`).
- **Payments**: Paddle **Billing** (sandbox by default) — signed server quote
  (`src/lib/pricing.ts`, trusted country header), `billing_reservations` (one
  active per user), merchant payment page with `_ptxn`, SDK-verified webhook
  into `billing_events`, and a worker (webhook-triggered plus a daily recovery
  cron) that re-reads Paddle and projects entitlements under a per-user
  `FOR UPDATE` lock. Unique provider IDs and an atomic `entitlementGrantedAt`
  claim prevent duplicate grants. Live mutations stay disabled in code
  (`../engineering/ENTITLEMENTS.md`).
- **Export jobs**: state machine (`pending → encoding → uploading →
  completed|failed`) in `src/lib/export/job-transitions.ts`, where `completed`
  is server-only. `/api/exports/complete` holds final authority over the bytes.
- **R2**: presigned single-PUT uploads (900 s, `video/mp4`), multipart above
  32 MB, signed GET downloads (3600 s), owner-prefixed keys, 503 fail-closed
  when unconfigured.
- **DB**: PostgreSQL (Supabase) via Prisma 6 — `prisma/schema.prisma` +
  `prisma/migrations` (26 models). Prisma Migrate is the single schema
  authority and migrations are additive-only; production **fails closed**
  (`DatabaseNotConfiguredError`) without a `postgres://` `DATABASE_URL`.
  Runtime uses the transaction pooler (`:6543`); DDL uses `DIRECT_URL`
  (`:5432`).
- **Rate limiting**: per-process in-memory (`src/lib/rate-limit.ts`) plus a
  distributed path (`rateLimitDistributed`, `rate_limit_buckets`) for login.
  The in-memory limiter resets on cold start — an accepted limitation.

### External services

| Service | Role | Doc |
| ------- | ---- | --- |
| PostgreSQL (Supabase) | Durable database | `../engineering/DATABASE.md` |
| Cloudflare R2 | Export + media-asset storage | `../engineering/STORAGE.md` |
| Paddle | Payments (quote, checkout, webhook, reconciliation) | `../engineering/ENTITLEMENTS.md` |
| Resend | Receipt/reset email (best-effort) | `../operations/ENVIRONMENT.md` |
| Vercel | Hosting, cron (`0 2 * * *` cleanup), env, logs | `../operations/DEPLOYMENT.md` |

### Authority boundaries

| Layer | Authoritative for | Never authoritative for |
| ----- | ----------------- | ----------------------- |
| Browser | UX state, script snapshots, upload *claims* (duration, fileSize, hasAudio) | plan, quotas, ownership, artifact validity, completion |
| Server (API routes) | entitlements, validation/clamping, artifact verification, signed URLs, activation | — |
| Database | identity, plan/expiry, orders, export records, quota ledgers | file bytes |
| R2 | export/media bytes (`headObject` size/content-type/eTag) | ownership, plan |
| Paddle | payment state (the only source that activates a plan) | anything else |

## Runtime topology

```text
Browser (studio)                    Vercel (Next.js)                 External
───────────────                     ────────────────                 ────────
Teleprompter ─┐
Camera+Mic ───┼─► MediaRecorder ─► IndexedDB ─► MediaBunny encode ─► MP4 Blob ─┐
Screen ───────┘                                                                ├─► R2 (signed PUT or multipart)
AuthModal ────┼─► Auth.js (credentials/OAuth) ─► PostgreSQL ────────────────┘
PricingModal ─┼─► /api/paddle/quote ─► Paddle ─► webhook ─► plan activation
LibraryPanel ─┴─► /api/exports, /download, /preview (signed GET URLs)
```

## Key directories

- `src/app/` — 21 pages: `/` (marketing), `/home`, `/studio`, `/studio/record`,
  `/studio/editor`, `/studio/editor/[projectId]`, `/projects`,
  `/projects/[id]`, `/library`, `/exports`, `/settings`, `/billing`, `/pay`,
  `/auth/signin`, `/auth/reset-password`, `/contact`, `/support/success`,
  `/legal/{privacy,terms,refund}`, `/offline`, plus `sitemap.ts` and
  `robots.ts`.
- `src/auth.ts` / `src/auth.config.ts` — Auth.js split (node vs edge-safe).
- `src/proxy.ts` — API JWT gate, CSP nonce, `x-request-id`.
- `src/lib/db/` — `prisma.ts` (client singleton; **fails closed** in
  production), `index.ts` (queries, atomic counters, checkout lock),
  `migrate.ts` (legacy JSON→DB one-shot import).
- `src/lib/` — `entitlements.ts` (plan contract), `r2.ts` (storage),
  `media-assets.ts` + `media-upload.ts` (asset pipeline), `rate-limit.ts`,
  `pricing.ts` (server prices), `projects.ts`, `composition.ts`,
  `voice-follow.ts` + `speech-recognition.ts`, `teleprompter-session.ts`,
  `observe/logger.ts`, `export/*` (encode pipeline), `billing/*` (Paddle),
  `recording-store.ts`, `local-exports-store.ts`, `local-projects-store.ts`.
- `src/hooks/` — `useExportPipeline`, `useRecorder`, `useCamera`,
  `useMasterRecording`, `useRecordingTimer`, `useVoiceFollow`,
  `useRegionalPricing`, `useStudioUI`, UI hooks.
- `public/sw.js` — service worker (offline fallback + hashed-asset cache only;
  never an API response, never an HTML document). Registered by
  `src/components/pwa/ServiceWorkerRegistrar` in production and unregistered in
  development. `public/site.webmanifest` is the install manifest
  (`start_url: /home`, `scope: /`).
- `src/__tests__/` — Vitest suites (161 files). `e2e/` — Playwright specs.
- `docs/` — the documentation map lives in `docs/README.md`.

## Server-authoritative boundaries

The client NEVER decides: plan, resolution ceiling, platform access, crop
permission, duration limit, quota counts, storage usage, price, order amount.
Every mutating API route loads the user from the DB by session id and derives
entitlements via `getEntitlements` + `isPlanActive`. See
`../engineering/ENTITLEMENTS.md`.

## Data stores

| Store | Purpose | Durability |
| ----- | ------- | ---------- |
| PostgreSQL | users, plans, exports, jobs, quotas, orders, billing, projects, media assets | Primary system of record |
| Cloudflare R2 | exported MP4s, uploaded media assets | Content; DB holds authoritative refs |
| IndexedDB (browser) | in-progress recordings, local exports, local projects | Ephemeral; recoverable via re-export |
| JSON files (legacy) | pre-DB user/token store | Migration source only (`migrate.ts`) |

## Background work

- `POST /api/export-jobs/cleanup` (secret-gated, Vercel cron `0 2 * * *`)
  deletes jobs older than 30 days and their R2 objects. `exports.job_id` is
  `ON DELETE SET NULL`, so completed exports survive job cleanup.
- `GET /api/internal/paddle/worker` (`CRON_SECRET`-gated, daily) reconciles
  Paddle state and projects missed entitlements.
