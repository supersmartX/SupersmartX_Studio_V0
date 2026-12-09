# AGENTS.md — SUPERSMARTX STUDIO

**Project:** SupersmartX Studio (Browser-based Creator Studio & Teleprompter SaaS)  
**Objective:** Maintain, improve, and scale a reliable, production-grade SaaS platform.

## 1. Tech Stack & Exact Commands

- **Stack:** Next.js 16 (App Router), React 19, TypeScript 5, Tailwind CSS v4, Prisma 6 + PostgreSQL, Auth.js v5 (`next-auth`), Paddle Node SDK v3, Cloudflare R2 (`@aws-sdk/client-s3`), Resend, `mediabunny` (video export/muxing).
- **Rule:** Do not upgrade frameworks, swap libraries (especially `mediabunny` or `@paddle/paddle-node-sdk`), or add dependencies without a concrete technical necessity.
- **Verification Commands:** Run applicable checks before reporting completion:
  - Env check: `npm run env:check`
  - Typecheck: `npx tsc --noEmit`
  - Lint: `npm run lint`
  - Unit/Integration tests (Vitest): `npm test` (must use isolated test DB; never production-looking URLs)
  - MP4 pipeline verification: `npm run test:mp4` (when touching recording/export logic)
  - E2E tests (Playwright): `npm run test:e2e` (when touching critical user/billing flows)
  - Production build: `npm run build`
  - Diff hygiene: `git diff --check`

## 2. Execution & Definition of Done

1. **Execute, don't just plan:** When given an implementation task, inspect relevant code, fix root causes, update dependent types/callers, add regression tests, and run verification. Do not stop at recommendations.
2. **Extend, don't duplicate:** Reuse existing services, Prisma models, and billing/storage pipelines. Never duplicate business logic between frontend components and API routes.
3. **Full-Stack Contract:** Every feature must follow `Frontend → API → Auth → Validation → Service → DB/Provider → Response → UI State`. Match request/response schemas strictly.
4. **Completion Criteria:** A task is complete _only_ when code works, existing flows remain intact, regression tests + TypeScript + lint + build pass, and results are verified (never fabricated).

## 3. Architecture & Domain Guardrails

### Auth & Security (`next-auth` v5)

- Enforce authentication and resource ownership server-side on every protected route; fail closed.
- Never trust client-supplied `userId` or `customerId` values.
- Use persisted database roles for authorization. Apply rate limits to sensitive endpoints. Never expose secrets to the browser.

### Paddle Billing (`@paddle/paddle-node-sdk`)

- **Extend existing architecture:** Preserve `billing_account`, `billing_transaction`, `billing_reservation`, `billing_operation`, `billing_event`, and `billing_adjustment` models, regional pricing, and reconciliation workers.
- **Webhooks:** Verify signatures using the **raw request body** and the Paddle notification signing secret (never the API key). Return non-2xx on invalid signatures. Persist events durably and idempotently before acknowledging. Handle out-of-order events (`customer.*`, `subscription.*`, `transaction.completed`).
- **Checkout & Entitlements:** Never grant access from client redirect params or close events. Correlate reservation, order, and Paddle transaction server-side. Preserve access through verified paid-through dates on scheduled cancellations; revoke on expiration.
- **Permanent Infrastructure:** **NEVER** delete or offer to delete Paddle notification destinations, webhook secrets, products, prices, customers, subscriptions, or transactions.

### Database (Prisma 6 + PostgreSQL)

- Use database transactions for multi-record mutations. Make critical operations idempotent.
- Never delete billing history to mask bugs. Never run production migrations (`prisma migrate deploy` / `db push`) or destructive DB commands without explicit authorization.

### Recording, Export (`mediabunny`) & Storage (Cloudflare R2)

- **Recording/Export:** Verify permissions, start/pause/stop, single active playback, cleanup of media streams/object URLs, platform aspect ratios, and plan restrictions. Prevent autoplay regressions.
- **Storage:** Validate file types/sizes server-side. Generate short-lived signed URLs via `@aws-sdk/s3-request-presigner` after verifying ownership. Never confirm upload/download success before server/storage confirmation.

### Email (Resend) & Frontend UX

- **Email:** Keep delivery server-side, validate recipients, and prevent duplicate sends. Never send real customer emails in automated tests.
- **UX States:** Every workflow requires clear loading, success, error, and retry states. Never show "Payment confirmed" or "Subscription active" without verified server entitlement. Free users must access Studio without blocking activation popups.

## 4. Safety & Git Hygiene

- **Strictly Prohibited without explicit authorization:**
  - Enabling Paddle Live mode, running real payments/cancellations, or modifying production env vars.
  - Running production DB mutations, deploying, or executing `git commit` / `git push`.
  - Printing secrets or committing `.env` files.
- Keep diffs minimal and focused. Do not delete working code just to make tests pass.

## 5. Final Report Format

Keep completion summaries concise and factual:

- **Implemented:** Actual changes and files affected.
- **Verification:** Exact Vitest/Playwright counts (passed/failed/skipped), TypeScript, lint, and build status.
- **Environment & Blockers:** Local vs. deployed status, Sandbox vs. Live, and any unresolved blockers or required authorizations.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
