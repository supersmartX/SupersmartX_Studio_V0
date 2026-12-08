# Security

## Trust model

Nothing the browser says is trusted for money, access or ownership. Every
mutating route loads the user from the database by session id, derives
entitlements with `getEntitlements` + `isPlanActive`, and scopes every query
by owner. A foreign resource id answers `404`, never `403`, so the API is not
an existence oracle. See `AUTHORIZATION.md`.

## Transport and headers

`src/proxy.ts` mints a per-document CSP nonce and applies the policy from
`src/lib/csp.ts` (the single authority); `next.config.ts` carries the static
headers (HSTS, frame and MIME guards). `/pay` allows Paddle's CDN, API hosts
and frame only on that route. Development serves no CSP, deliberately.

## Secrets

- Server-only: `AUTH_SECRET`, `DATABASE_URL`/`DIRECT_URL`, the four `R2_*`
  variables, `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `CRON_SECRET`,
  `CLEANUP_SECRET`, `RESEND_API_KEY`, `OBSERVE_SALT`.
- Browser-visible by design: the Paddle **client** token (a public identifier,
  never the API key).
- Never print, log, commit or paste a secret. `.env*` files are never committed.

## Payments

Webhook signatures are verified over the **raw** request body with the
notification signing secret (never the API key), invalid signatures get a
non-2xx response, and a verified event is persisted before acknowledgement.
Browser redirects and callbacks never grant access. Merchant checkout URLs
must match the configured HTTPS origin and path exactly, with no credentials
or fragments. Entitlement projection locks the user row; duplicate and
out-of-order deliveries are idempotent. Live mutation gates stay closed until
release evidence is recorded (`../billing/PAYMENT_REMEDIATION.md`).

## Storage

R2 keys are owner-prefixed and server-generated; downloads use short-lived
signed URLs issued only after auth, ownership and entitlement checks. The
bucket is private. See `../engineering/STORAGE.md`.

## Abuse controls

- Login: 5 failed attempts → 15-minute lockout, plus distributed IP rate
  limiting.
- Password reset: single-use hashed tokens, generic response either way (no
  account enumeration), reset bumps `session_version` to kill all sessions.
- Uploads and exports: bounded bodies, allowlisted content types, per-user
  rate limits, size caps enforced against real bytes.

## Release checks

CSRF review, request bounds, dependency scanning, secret isolation and data
retention review are part of release verification, not optional extras.
No production database or provider mutation is part of local verification.
