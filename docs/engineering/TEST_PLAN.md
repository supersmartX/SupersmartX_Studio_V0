# Test plan

## Layers

| Layer | Tool | Location | Scope |
| ----- | ---- | -------- | ----- |
| Unit | Vitest | `src/lib/**` + `src/__tests__/` | entitlements, pricing, R2 keys, export transitions, voice-follow, geometry |
| Integration | Vitest | `src/__tests__/*route*.test.ts` | route handlers with mocked DB/R2 — auth, ownership, validation, idempotency |
| Component | Vitest + Testing Library (jsdom) | `src/__tests__/*.test.tsx` | dialogs, switchers, shell, studio surfaces |
| E2E | Playwright | `e2e/` | real browser recording → review → export flows |
| Artifact | Node script | `npm run test:mp4` | real MP4 bytes and composition accuracy |

## Commands

```bash
npm test              # full Vitest suite
npm run test:coverage # with coverage
npm run test:e2e      # Playwright
npm run test:mp4      # MP4 artifact verification
```

## Gates before declaring work complete

1. Targeted regression tests for the change.
2. Full Vitest suite with exact passed/failed/skipped counts.
3. `npx tsc --noEmit`.
4. `npm run lint`.
5. `npm run build`.
6. `git diff --check`.

## Rules

- Use an **isolated** database. Never allow a database-backed suite to write to
  a production-looking `DATABASE_URL`.
- Never weaken or skip an assertion to obtain a green result — fix the cause or
  update the test to the shipped contract and say so.
- Never fabricate results: report the numbers the runner printed.
- Provider sandbox verification, PostgreSQL concurrency suites and migration
  rehearsals are separate acceptance evidence, not part of the routine run.

## Payment acceptance checks

- An unpaid transaction notification never grants access.
- A renewal with inherited enrollment metadata and a new transaction ID applies
  its period without changing the original reservation identity.
- A foreign subscription/customer or an invalid original consent is rejected
  for review.
- Temporarily incomplete paid transaction details are retried, not permanently
  classified as invalid.
- Concurrent grants/refunds for one user are serialized by the per-user lock.
- Only the configured origin/path merchant URL is accepted; lookalikes and
  embedded credentials are rejected.
- A durable webhook receipt does not wait on a slow worker trigger.
