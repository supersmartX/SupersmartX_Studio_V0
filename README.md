# SupersmartX Studio

Browser-based creator studio: a voice-activated teleprompter, a camera/
screen recorder, a no-timeline canvas editor, and a multi-ratio MP4 export
pipeline — with an optional cloud library and Paddle subscriptions.

Record once, edit on one canvas, publish every platform ratio from the same
take. Nothing is installed; the whole pipeline runs in the browser.

## What the product does

- **Teleprompter** — script-driven prompting whose scroll follows the speaker's
  own pace (speech recognition in `src/lib/voice-follow.ts`), with a
  deterministic clock as the fallback.
- **Record** — camera, microphone and screen capture (`useRecorder`,
  `useScreenCapture`, `useScreenCameraComposition`) into IndexedDB chunks.
- **Edit** — a single-canvas editor (`src/components/editor/VideoEditor.tsx`)
  for text, captions, stickers, background and audio. There is no timeline.
- **Export** — MediaBunny encodes MP4 in the browser at the platform preset
  (16:9, 9:16, 1:1, 4:5) the server authorises for the user's plan.
- **Library / Projects** — Creator accounts store recordings, media assets and
  compositions in Cloudflare R2 with PostgreSQL metadata; Free accounts stay
  local/device-only by design (see `docs/engineering/ENTITLEMENTS.md`).

## Stack

| Concern | Choice |
| ------- | ------ |
| Framework | Next.js 16 App Router (Turbopack), React 19, TypeScript |
| Styling | Tailwind CSS 4 + semantic CSS variables |
| Auth | Auth.js (NextAuth v5) — credentials + optional Google OAuth |
| Database | PostgreSQL (Supabase) via Prisma 6 |
| Storage | Cloudflare R2 (S3 API, presigned PUT / multipart) |
| Payments | Paddle Billing (sandbox by default) |
| Email | Resend (reset + receipt, best-effort) |
| Media | MediaRecorder capture, MediaBunny encode |
| Tests | Vitest + Testing Library (unit/integration), Playwright (e2e) |

## Requirements

- Node.js 20+
- A PostgreSQL database reachable through `DATABASE_URL`
- Optionally Cloudflare R2, Paddle and Resend credentials for those flows

## Local development

```bash
npm install            # runs `prisma generate` on postinstall
npm run env:check      # validates the required environment variables
npm run dev            # Next dev server on http://localhost:3000
```

`npm run dev` verifies the environment first (`scripts/check-env.mjs`), so a
missing variable fails at startup rather than on first request.

### Database

```bash
npx prisma migrate deploy    # apply migrations (production-safe)
npx prisma migrate dev       # create a new migration while developing
```

Prisma Migrate is the single schema authority. Migrations are additive-only —
never rename or drop a table or column that the application code relies on.

## Tests

```bash
npm test                # Vitest unit + integration suite
npm run test:coverage   # same, with a coverage report
npm run test:e2e        # Playwright end-to-end suite
npm run test:mp4        # real MP4 encode/artifact verification
```

Database-backed suites must point at an isolated test database. Never run them
against a production-looking `DATABASE_URL`.

## Quality gates

```bash
npx tsc --noEmit        # TypeScript
npm run lint            # ESLint
npm run build           # production build
git diff --check        # whitespace hygiene
```

## Project layout

```text
src/app/            routes and API handlers (App Router)
src/components/     UI — studio, editor, library, shell, billing, settings
src/hooks/          client state (recorder, export pipeline, camera, voice-follow)
src/lib/            domain services — entitlements, r2, billing, export, db
src/constants/      platform presets and pricing-plan copy
prisma/             schema + migrations
e2e/                Playwright specs
docs/               product, engineering, security, billing, operations
```

## Documentation

Start at [`docs/README.md`](docs/README.md), then
`docs/core/ARCHITECTURE.md`, `docs/engineering/TEST_PLAN.md` and
`docs/operations/PRODUCTION-RUNBOOK.md`.

`AGENTS.md` holds the engineering rules every contributor (human or agent)
must follow.

## License

Proprietary. All rights reserved.
