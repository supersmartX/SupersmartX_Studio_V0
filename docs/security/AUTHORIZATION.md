# Authorization

Two layers, both mandatory:

1. **Request gate** (`src/proxy.ts`, the Next 16 proxy; replaces `middleware.ts`):
   for `/api/*` it verifies the NextAuth JWT has an `id`; else 401. Public
   routes are `PUBLIC_API_ROUTES` (prefix): `/api/auth/*`, health,
   observe/client-error, the Paddle worker (its own `CRON_SECRET`),
   export-jobs/cleanup (its own timing-safe secret), plus the exact-match
   `EXACT_PUBLIC_API_ROUTES`: `/api/paddle/webhook` (signature-verified) and
   `/api/paddle/pricing` (advertising prices only). It also stamps
   `x-request-id` on every response and mints the per-document CSP nonce for
   production pages. Page-level gating uses `requireSession()`
   (`src/lib/auth-gate.ts`) so anonymous visitors get a sign-in redirect with a
   `callbackUrl`.
2. **Per-route checks** (every protected route): `auth()` → `findUserById`
   → `isPlanActive` → entitlement check → **ownership-scoped query**
   (`findExportByIdAndUser`, `findExportJobByIdAndUser`).

No route trusts client-supplied user ids. R2 keys are validated against the
`exports/{userId}/` prefix in `/api/exports/complete`, and
`PATCH /api/export-jobs/[id]` accepts only progress/failure reporting:
completion status and result fields (`resultR2Key`, `resultExportId`,
`resultFileSize`) are written exclusively by the server's completion paths, and
a completed job's identifiers are verified against an owned export row before
being echoed back. `exportId` path/query params reject `..` traversal.

Verified pattern (example: `GET /api/download?exportId=`): 401 unauthenticated
→ 503 storage unconfigured → 429 rate-limited → 401 unknown user → 403
expired plan / no entitlement → 404 foreign or missing export → quota consume
→ signed URL. Cross-user access returns 404 (not 403) to avoid id oracles.
