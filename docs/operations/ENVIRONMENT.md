# Environment Variables

Source of truth for names: `.env.example`. Required in production:

| Variable | Purpose | Notes |
| -------- | ------- | ----- |
| `NEXTAUTH_SECRET` (or `AUTH_SECRET`) | JWT/session signing | ≥32 chars, random. Auth refuses to start in prod without it (`src/auth.ts`) |
| `NEXTAUTH_URL` / `NEXT_PUBLIC_APP_URL` | Absolute URLs (OAuth, Paddle return URL) | Must be `https://studio.supersmartx.com` in prod |
| `DATABASE_URL`, `DIRECT_URL` | PostgreSQL (Supabase) | **Both required** — `DATABASE_URL` is the Supavisor transaction pooler (`:6543`) used at runtime; `DIRECT_URL` is the session/direct connection (`:5432`) Prisma Migrate needs. Production fails closed with `DATABASE_NOT_CONFIGURED` when `DATABASE_URL` is missing or is not a `postgres://` DSN. There is no file/in-memory fallback in any environment. See DATABASE.md |
| `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET` | Paddle SDK and signed webhook inbox | Server-only; `PADDLE_ENVIRONMENT` must be explicitly `sandbox` or `live`. Missing/invalid mode disables the SDK client. |
| `PADDLE_ENVIRONMENT` | Paddle SDK environment | Explicit `sandbox` or `live`; never inferred from `NODE_ENV`. Current checkout and cancellation mutations are sandbox-only. |
| `PADDLE_LIVE_CHECKOUT_DISABLED` | Reserved checkout safety gate | Current code permits checkout and cancellation only in `sandbox`, so live mutations stay disabled regardless of this value. It stays `true` until a reviewed change adds live support; enabling live requires sandbox evidence, DB rehearsal, and production-readiness approval first. |
| `PADDLE_CHECKOUT_URL` | Approved merchant payment page | Primary HTTPS page (origin + path) that `checkoutUrl` must match. Paddle builds the returned link from this page; set the Paddle default payment link (sandbox) to the same URL so the returned path matches. The server supplies `_ptxn` when Paddle omits it and rejects a conflicting value. Other hosts, paths, credentials, or fragments are rejected. Unset → checkout answers `503`. |
| `PADDLE_CHECKOUT_URLS` | Additional approved payment pages | Optional comma-separated extras matched by origin + path (for example a preview domain). Same safety rules as the primary page. |
| `PADDLE_CLIENT_TOKEN` | Paddle.js sandbox client token | Server-rendered into `/pay`; must be a public `test_…` token, never the API key. The page refuses to render without a sandbox environment and a matching token. |
| `PADDLE_SANDBOX_PRICE_CREATOR_MONTHLY`, `PADDLE_SANDBOX_PRICE_CREATOR_YEARLY` | Sandbox catalog mapping | Must identify active recurring Paddle prices with no trial, price override, or unreviewed tax total. |
| `PADDLE_SANDBOX_AMOUNT_MONTHLY`, `PADDLE_SANDBOX_AMOUNT_YEARLY`, `PADDLE_SANDBOX_CURRENCY` | Sandbox quote mapping | Checked against the Paddle price and paid transaction before checkout/grant. |
| `PADDLE_LIVE_PRICE_CREATOR_MONTHLY`, `PADDLE_LIVE_PRICE_CREATOR_YEARLY`, `PADDLE_LIVE_AMOUNT_MONTHLY`, `PADDLE_LIVE_AMOUNT_YEARLY`, `PADDLE_LIVE_CURRENCY` | Reserved live mapping | Not used for checkout; live mutations remain disabled. |
| `CRON_SECRET` | Project cron bearer secret | Vercel sends `Authorization: Bearer $CRON_SECRET` to every cron path. The Paddle worker compares it directly; the cleanup route compares it against `CLEANUP_SECRET`, so `CLEANUP_SECRET` must hold the same value. |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME` | Cloudflare R2 | All four required; else 503. Bucket must be PRIVATE |
| `R2_SIGNED_URL_TTL_SECONDS` | Download URL TTL | Default 3600 |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | OAuth | Optional; enables Google provider |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | Password reset and Studio payment confirmations | Optional; Paddle confirmation is sent after `transaction.completed`, best-effort, to Paddle's verified customer email. Paddle sends the official invoice separately. |
| `CLEANUP_SECRET` | Nightly export-job cleanup auth | Constant-time compared; endpoint 401s without it. Must equal `CRON_SECRET`, because Vercel sends one bearer value to both cron paths. |
| `ADMIN_EMAIL` | Admin payment notifications | Optional |
| `DISCORD_WEBHOOK_URL` | Feedback submissions (`POST /api/feedback` only — not an alert channel) | Optional; unset → feedback returns 503 |

## Paddle Billing release gates

Checkout and cancellation mutations are implemented for `PADDLE_ENVIRONMENT=sandbox`
only (`isPaddleCheckoutEnabled()`), and every payment route fails closed with
`503` when the environment, SDK client, catalog mapping, or approved payment page
is missing. Live checkout requires a reviewed code change plus the evidence in
`../billing/PADDLE_MIGRATION_IMPLEMENTATION_REPORT.md`. No live payment is required for
automated tests: use mocked network and dummy credentials.

Verified webhook events are applied by `GET /api/internal/paddle/worker`, which
is triggered after each first-time webhook receipt and re-run by Vercel Cron once
daily (`0 3 * * *`) as a recovery sweep. It authenticates with `CRON_SECRET`.
Failed events remain in `billing_events` with `status='review'` and `last_error`;
there is no operator endpoint that releases entitlement for Paddle Billing.

## Three-environment workflow (local / Preview / production)

Vercel Git integration deploys `main` to Production and every other branch/PR to
a Preview deployment. The table below is the per-environment assignment policy;
`.env.preview.example` is the paste-ready Preview template and `.env.example`
carries the same matrix inline.

| Resource | Local (`npm run dev`) | Vercel Preview | Production |
| --- | --- | --- | --- |
| Database (`DATABASE_URL`, `DIRECT_URL`) | Disposable Postgres (Docker or a throwaway Supabase project) | Dedicated staging database | Production Supabase project |
| R2 (`R2_*`) | Unset (local exports) or a staging bucket | Dedicated staging bucket + scoped token | Production bucket |
| Paddle | Sandbox (`PADDLE_ENVIRONMENT=sandbox`) | Sandbox (live is force-disabled in code on previews) | `live` |
| `NEXTAUTH_URL` / `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` | **Unset** — derived from the deployment origin | `https://studio.supersmartx.com` |
| Google OAuth | Unset (email+password) or a staging OAuth client | Staging OAuth client, or unset | Production OAuth client |
| Resend | Unset | Resend test sender/domain | Production sender |
| `CRON_SECRET` / `CLEANUP_SECRET` | Unset | Preview-specific values | Production values |

### Hard safeguards in code (not config)

1. `src/lib/app-url.ts` — one resolver for every self-referential URL (reset
   emails, billing worker trigger). On a Vercel Preview it uses the
   deployment's own origin (`VERCEL_URL`, override with `PREVIEW_APP_URL`), so
   a preview can never email or call back into production, even when
   production URL variables leak into the preview environment.
2. `src/lib/billing/paddle.ts` — `isPaddleCheckoutEnabled()` returns `false`
   when `VERCEL_ENV === 'preview'`, regardless of `PADDLE_ENVIRONMENT` or the
   kill switch. Live money can only move on a production deployment.
3. `scripts/check-env.mjs` (`npm run env:check`, also runs before `npm run
   dev`) — classifies the active environment file and warns when a
   non-production environment points at production-like resources (Supabase
   host, live Paddle token, production URLs, R2 credentials). It never prints
   secret values. `STRICT_ENV_CHECK=1` makes findings fatal;
   `ENV_CHECK_ACK=db,r2,urls,paddle` acknowledges deliberate cases (e.g. a
   dedicated staging Supabase project).
4. The vitest guard (`src/__tests__/helpers/test-database.ts`) already refuses
   to run destructive DB suites against anything that looks like the deployed
   database.
5. `/api/health` reports `db_host` to signed-in operators, so any deployment
   can be proven to target the intended database without reading secrets.

### Remaining safeguards to configure manually (Vercel / GitHub dashboards)

- GitHub branch protection on `main`: require PR + passing CI (lint,
  typecheck, tests, build) before merge; no direct pushes.
- Vercel: require at least one approval on Preview deployments before
  promotion, and keep Production env vars assigned to the Production
  environment only (staging values in Preview, nothing shared).
- Supabase: create the staging project and its pooler credentials; note both
  `DATABASE_URL` (`:6543`) and `DIRECT_URL` (`:5432`) forms.
- Paddle sandbox: point a sandbox webhook at the stable staging URL (or
  accept that per-preview webhook delivery is unconfigured; checkout quotes
  still work without it).
- Rotate any secret that has ever been pasted into more than one environment.

### Database migrations across environments

- Migrations are files in `prisma/migrations`, generated locally against a
  disposable database (`DATABASE_URL` pointed at Docker Postgres, then
  `npx prisma migrate dev`).
- Staging: `DATABASE_URL`/`DIRECT_URL` set to staging, `npx prisma migrate
  deploy`. Verify with `/api/health` (`schema_version`, `db_host`).
- Production: same command with production credentials, run only after the
  preview deploy of the same commit has been verified. `migrate deploy` is
  forward-only and idempotent — never `db push` or `migrate reset` against
  staging or production.

### Testing a feature without touching production

1. Branch from `main`; push the branch → Vercel builds a Preview.
2. Confirm the Preview targets the staging database via `/api/health`
   (`db_host` must be the staging host).
3. Exercise the feature with staging data and sandbox Paddle; live checkout is
   hard-disabled there.
4. For purely local work, run `npm run dev` with a disposable database and no
   R2/Resend credentials; `npm run env:check` flags any production leak.

### Releasing an approved feature

1. PR passes CI on GitHub (the branch-protection gate).
2. Verify the PR's Preview deployment in the browser.
3. Merge to `main` → Vercel Production build.
4. If migrations are included, they must already have been applied to
   production with `npx prisma migrate deploy` before or immediately with the
   deploy (forward-only migrations are safe to apply just before the cutover).
5. Post-deploy: `/api/health` (status `healthy`, correct commit SHA, correct
   `db_host`), then one sandbox-free smoke pass (sign in, record, editor load,
   export) and a watch on `billing_events` for the next webhook.

### Rollback and backup

- Application: Vercel instant rollback to the previous deployment (see
  ROLLBACK.md / DEPLOYMENT.md §8). No data is affected.
- Database: Supabase daily backups/PITR cover the production project; the
  staging project should have its own backup schedule. Restore procedures are
  in ROLLBACK.md. Forward-only migrations are reverted by writing a new
  migration, never by rewinding `_prisma_migrations`.
- Recordings/exports: R2 versioning or a periodic sync of the production
  bucket gives recovery for user media; the MediaAsset rows in Postgres
  remain the index of truth.
