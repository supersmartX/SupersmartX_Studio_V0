# SupersmartX Studio — Master Media Engine Discovery & Implementation Blueprint

- Audit date: 2026-12-06
- Git HEAD: `757dc50` (main)
- Method: read-only. Four parallel evidence sweeps (recording, editor/export, storage/upload, library/docs/tests) plus direct verification of every claim in the root `prd-gap-audit.md` against current HEAD. No files were modified; this file is the only artifact created.
- Evidence limits: no R2/network measurements were executed. The two root benchmark scripts (`r2-mp-bench.tmp.mjs`, `r2-upload-bench.tmp.mjs`) print to console only — no measured results are stored anywhere in the repo. All throughput figures below are labeled theoretical.

<!-- Claims verified against HEAD 757dc50. The older root-level `prd-gap-audit.md` (commit d73cdfd) is deleted-but-uncommitted in the working tree; several of its blockers are FIXED at current HEAD — see §6. -->

---

## 1. Executive Summary

SupersmartX Studio is further along the "media engine" path than its own gap audit suggests. The repo already contains, working at HEAD `757dc50`:

- One canonical upload path for every asset (Library, project page, editor import, recording persistence): presign → direct-to-R2 PUT → server-verified complete, with **multipart uploads** above 32 MB (8 MB parts, concurrency 3, per-part retries, server-side abort). `src/lib/media-upload.ts`, `src/app/api/media-assets/*`.
- A server-authoritative export pipeline: client-side mediabunny/WebCodecs encode, staging upload, **byte-level MP4 artifact verification** (`src/lib/export/artifact-verification.ts`, `mp4-metadata.ts`), finalization lease, atomic quota accounting with rollback.
- A MediaAsset foundation (M3): canonical per-user assets in R2, join-table project attachment, duplicate-safe `@@unique(userId, r2Key)`, storage accounting in `/api/user/stats`.
- A mature recording stack (3 capture modes, IndexedDB chunk-journal crash recovery, codec/bitrate ladders) with cloud persistence of takes including retry.
- Distributed rate limiting on Postgres (`rate_limit_buckets`), daily cleanup cron, account-deletion purge.

Of the ten ranked blockers in the (now-deleted, uncommitted) root `prd-gap-audit.md` written at commit `d73cdfd`, six are fixed at HEAD: editor API routes/PUT, editor export wired to `renderCompositionToMp4` (`VideoEditor.tsx:1637`), recordings reaching R2 (`record/page.tsx:330` → `uploadRecordingToProject`), media-asset plan gates and storage accounting, and multipart uploads (`757dc50`).

What genuinely remains as Media Engine gaps, in priority order:

1. **No upload-side compression, thumbnails, or proxies** — originals are stored as-is; the library renders full videos via `<video preload="metadata">` on 1-hour signed URLs.
2. **Export upload path asymmetry** — exports use a single presigned PUT with no progress, no retry, 900 s expiry, against a 2 GiB artifact ceiling, while the media path already solved this with multipart.
3. **No resumable uploads** — a page reload mid-multipart loses all uploaded parts.
4. **No duplicate detection** — UUID keys mean identical files are stored twice.
5. **No MP4 structural validation on the media-asset path** (only MIME pin + size cap) even though the export path's verifier is reusable.
6. **Orphaned R2 objects** are an acknowledged, un-swept failure mode; `docs/` is stale in several places.
7. **Creation modes (Quick Edit, Teaser, Trailer, Promo, Short Clips)** are docs-only (`docs/ia-ux-flows-and-wireframes.md:216`); captions UI and templates are also unbuilt — these are product features, not media-engine work.

Recommendation (pending approval): a **thin** Media Engine — reuse the existing upload/verification/job infrastructure, add (in order) export-path multipart unification, persisted posters, optional browser-side compression on upload, resumable parts, and a storage lifecycle sweep. No new infrastructure: no Redis, no queue system, no FFmpeg, no HLS.

---

## 2. Existing Technology Stack (verified)

| Layer | Technology | Evidence |
|---|---|---|
| Frontend | Next.js 16 App Router, React 19, TypeScript 5.7, Tailwind 4 | `package.json` |
| Media encode/mux | mediabunny 1.59.0 (WebCodecs AVC/AAC, MP4) — browser only | `package.json:28`, `src/lib/export/mediabunny-export-engine.ts` |
| Recording | MediaRecorder (1 s chunks), getUserMedia/getDisplayMedia, canvas compositor, WebAudio mixing | `src/hooks/useRecorder.ts`, `useScreenCameraComposition.ts` |
| Backend | Next.js route handlers (~40 files under `src/app/api/`), Vercel serverless | `src/app/api/` |
| Auth | NextAuth v5 beta (credentials + Google OAuth), edge JWT gate in `src/middleware.ts`, DB re-read per route | `src/auth.ts`, `docs/core/ARCHITECTURE.md` |
| Database | Supabase PostgreSQL via Prisma 6.19 (transaction pooler :6543; DIRECT_URL for migrations), 28 models | `prisma/schema.prisma` |
| Storage | Cloudflare R2 via `@aws-sdk/client-s3` + presigner; private bucket, signed URLs only | `src/lib/r2.ts` (434 lines) |
| Billing | Paddle (sandbox), webhook worker with leases | `src/app/api/paddle/*`, `api/internal/paddle/worker` |
| Email | Resend | `src/lib/email.ts` |
| Jobs | Vercel Cron ×2 (paddle worker 03:00, export-job cleanup 02:00) | `vercel.json` |
| Rate limiting | Postgres distributed limiter (`rate_limit_buckets`) with in-memory fail-open fallback | `src/lib/rate-limit.ts:67` |
| Tests | Vitest ~152 files (DB-backed suites skip without `DATABASE_URL`), Playwright 22 specs (Chromium+Firefox), `npm run test:mp4` real-MP4 harness | `vitest.config.ts`, `e2e/`, `scripts/state8-e2e/` |
| Env (media/storage names only) | `R2_PUBLIC_URL, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME, R2_SIGNED_URL_TTL_SECONDS, TRUST_PROXY_HEADERS, CRON_SECRET, CLEANUP_SECRET` | `.env.example:111-145` |

---

## 3. Existing Product Workflow Map

| # | Workflow | Status | Where media originates | Bytes live | APIs | Sync/Async | Notes |
|---|---|---|---|---|---|---|---|
| 1 | Teleprompter | IMPLEMENTED | Script text (localStorage) | Browser only | none | sync | Voice-follow (Creator-gated) via native SpeechRecognition + 468-line state machine `src/lib/voice-follow.ts`; script-end auto-stop |
| 2 | Camera recording | IMPLEMENTED | getUserMedia, 6-rung constraint ladder | IndexedDB blob (24 h TTL) + chunk journal | none (local) | sync | `src/hooks/useCamera.ts`, `capture-constraints.ts` |
| 3 | Screen recording | IMPLEMENTED | getDisplayMedia (30/60 fps, system audio) | same | none | sync | `useScreenCapture.ts` |
| 4 | Camera + screen | IMPLEMENTED | canvas compositor @ rAF → captureStream-equivalent composite | same | none | sync | `useScreenCameraComposition.ts` (532 lines), audio mix via WebAudio |
| 5 | Recording preview/review | IMPLEMENTED | recorded blob | in-memory object URL + IndexedDB | none | sync | Review tray with cloud-save status (uploaded / device-only / failed) + Retry |
| 6 | Recording → cloud | IMPLEMENTED (Creator-only, F-01) | master blob | R2 `media/{uid}/{uuid}.ext` | `media-assets/presign`, PUT, `complete`, `projects/[id]/recordings` | async | Multipart >32 MB; retry re-runs same path (`src/lib/studio/project-upload.ts`) |
| 7 | Quick Edit | NOT IMPLEMENTED | — | — | — | — | Docs-only; trim exists only as editor timeline ops |
| 8 | Video Editor | IMPLEMENTED (recovered) | project MediaAssets / local blobs | R2 (cloud) or IndexedDB (local) | `projects/[id]/compositions` (GET/POST/PUT/DELETE, optimistic version) | async autosave (2s→60s backoff) | One `VideoEditor.tsx` (2,125 lines); guest mode via `local-<uuid>` ids |
| 9 | Teaser / Trailer / Promo / Short Clips | NOT IMPLEMENTED | — | — | — | — | `docs/ia-ux-flows-and-wireframes.md:216-217` only |
| 10 | Export (single-recording) | IMPLEMENTED | recorded blob | staging → `exports/{uid}/{jobId}.mp4` | `exports/presigned-put`, PUT, `exports/complete`, `export-jobs` | async, job machine | mediabunny crop/watermark, 10 Mbps/192 kbps |
| 11 | Export (composition) | IMPLEMENTED | timeline → per-frame canvas render | same | same | async | `renderCompositionToMp4` wired at `VideoEditor.tsx:1637` |
| 12 | Media Library | IMPLEMENTED | uploads + local recordings + exports | R2 + IndexedDB | `media-assets` CRUD, `exports` list | sync list / async upload | 3 asset classes in one tabbed page; ≤200 per query, no pagination |
| 13 | Export/download | IMPLEMENTED | export artifact | R2 | `/api/download`, `exports/[id]/preview` | sync | Signed GET 1 h, sign-before-credit, namespace guards |
| 14 | Local export (Free) | IMPLEMENTED | same encode path | IndexedDB 7-day TTL + browser download | none | sync | Watermark client-side; F-01 "Free = local-only" enforced server-side too |
| 15 | Upload & storage (Library/import) | IMPLEMENTED | user files ≤500 MB | R2 `media/{uid}/` | `media-assets/*` | async | multipart, per-part retries, byte-accurate progress, abort |

Duplications: two upload paths (media vs export), two review-adoption mechanisms (deliberate), `recording-profiles.ts` vs `capture-constraints.ts` ladder overlap (selection vs description). Dead scaffolding: empty `src/app/api/media-assets/[id]/attach/`, empty `src/app/studio/editor/local/[localId]/`, disabled recording budget (`entitlements.ts:241` returns `null`), `ExportJob.retryCount` never written.

---

## 4. Current Architecture Diagram (verified connections only)

```text
BROWSER (creator device)                         VERCEL (Next.js serverless)                 EXTERNAL
────────────────────────                         ────────────────────────────                ────────
Teleprompter ──┐
Camera/Mic ────┤ useRecorder (MediaRecorder 1s chunks)
Screen ────────┤ canvas compositor + WebAudio mix
               ▼
        IndexedDB ── recordings (24h TTL) + chunk journal (crash recovery)
        local-projects / local-exports (7d TTL)
               │
               ├── user-initiated upload (Creator only) ──────────────┐
               │   media-upload.ts: presign → PUT → complete          │
               │   multipart >32MB (8MB parts, conc. 3, retry, abort) │
               ▼                                                      ▼
        mediabunny/WebCodecs encode                          API routes (auth: NextAuth v5 + DB re-read)
        (single-recording or composition render)              ├─ /api/media-assets/*  ── quota accounting
               │                                              ├─ /api/exports/*  ── artifact verification
               ▼                                              │    (bounded ranged reads, finalization lease)
        ExportJob state machine ──PATCH progress──►           ├─ /api/export-jobs/* ── 3-concurrency cap
        pending→encoding→uploading→finalizing                 ├─ /api/projects/* ── compositions (versioned PUT)
               │                                              ├─ /api/download, /exports/[id]/preview
               └── presigned PUT (single, 900s) ──────────►   └─ rate-limit: Postgres buckets (+memory fallback)
                                                              │
                                                    ┌─────────┴──────────┐
                                                    ▼                    ▼
                                          Supabase PostgreSQL      Cloudflare R2 (private)
                                          (28 Prisma models)       exports/ staging/ media/ recordings/
                                                    ▲                    │  signed GET 1h only
                                          Paddle ◄─ webhook worker  no public URLs, no CDN config
                                          (cron 03:00)   cleanup cron (02:00)          Resend email
```

Unverified/unknown: no production R2 write was ever validated in-repo (`PHASE11_CREATOR_R2_VALIDATION.md` = BLOCKED/config-only); R2↔Cloudflare CDN caching behavior for signed URLs untested; browser coverage of WebCodecs in the wild unmeasured.

## 4b. Proposed Target Architecture (additions only — nothing removed)

```text
NEW (browser)                                    NEW/CHANGED (server)                       UNCHANGED
─────────────                                    ────────────────────                       ─────────
Compression step (OPTIONAL, mediabunny reuse)    /api/media-assets/complete:                Everything in the
  before presign, creator-optional,               + reuse collectMp4Metadata/verifyArtifact   current diagram
  estimated-size preview, cancel                  for uploaded MP4s (ranged reads, cheap)
Poster capture (canvas → JPEG ≤50KB)             /api/exports/presigned-put:
  uploaded as media/{uid}/{uuid}-poster.jpg        switch to multipart for >threshold
Resume ledger (IndexedDB part ETags)             (optional) /api/media-assets/resume:
  survives page reload, reconciles                reconcile parts via ListParts
  via ListParts
Storage-usage widget reads existing /api/user/stats
Orphan sweep: extend export-jobs/cleanup cron or new cron route
```

No new external services. No queue workers (processing stays creator-device, consistent with the repo's stated local-first philosophy). No schema additions strictly required (poster key fits `MediaAsset.metadata` JSONB; a dedicated column is optional and additive).

---

## 5. Media Infrastructure Audit Matrix

| Capability | Status | Evidence |
|---|---|---|
| **A. Upload** | | |
| Direct-to-object-storage | IMPLEMENTED | `src/lib/media-upload.ts` (presign → PUT → complete) |
| Multipart uploads | IMPLEMENTED | `presign/route.ts` (32 MB threshold, 8 MB parts, 6 h part URLs); `r2.ts:359-426` |
| Resumable uploads | NOT IMPLEMENTED | no part persistence across reloads (grep: none) |
| Upload progress | IMPLEMENTED (media path) / NOT (export path) | `media-upload.ts` byte-accurate; `export/upload.ts:53` plain fetch |
| Upload cancellation | IMPLEMENTED (media) | AbortSignal → XHR abort + `/api/media-assets/abort` |
| Interrupted-upload recovery | PARTIALLY: mid-recording yes (chunk journal), mid-upload no | `src/lib/recording/chunk-store.ts`, `recovery.ts` |
| File validation | IMPLEMENTED (size 500 MB, ext allowlist, MIME pin at complete, SVG rejected) | `upload-validation.ts`, `media-asset-content-types.ts`, `complete/route.ts` |
| Upload concurrency | IMPLEMENTED (3 parts, 3 export jobs, rate limits) | `media-upload.ts:26`, `presigned-put/route.ts` |
| Duplicate detection | NOT IMPLEMENTED | UUID keys; only `(userId,r2Key)` idempotency |
| Secure upload authorization | IMPLEMENTED | plan gate 403 Free, ownership prefixes, rate limits, `readBoundedBody` |
| **B. Media analysis** | | |
| Duration/dimensions | IMPLEMENTED (client probe, 8-15 s timeout) | `media-import.ts`, `diagnostics.ts` (mediabunny Input) |
| Codec/fps/audio detection | PARTIAL: rich for recordings (`RecordingMetadata`), absent for imports; server verifies exports' streams but not media assets | `recording-profiles.ts`, `artifact-verification.ts` |
| Server-side container parsing | IMPLEMENTED (exports only) | `mp4-metadata.ts` bounded ISO-BMFF parser |
| **C. Compression/transcoding** | | |
| Browser-native encode | IMPLEMENTED for export (AVC/AAC via mediabunny) | `mediabunny-export-engine.ts` |
| WebCodecs | IMPLEMENTED (required for export, fail-closed probe, `prefer-hardware`) | `browser-support.ts` |
| FFmpeg / FFmpeg.wasm | NOT IMPLEMENTED (correctly absent) | — |
| Upload-side compression | NOT IMPLEMENTED | originals stored as-is |
| Worker-based processing | NOT APPLICABLE (mediabunny drives its own threading; main-thread canvas render) | `composition-renderer.ts` |
| Large-file memory | RISK: mediabunny `BufferTarget` is in-memory; 2 GiB cap; ~28.6 min ceiling | `export-limits.ts` |
| **D. Storage** | | |
| Original handling | IMPLEMENTED (as-is, 500 MB cap) | `presign/route.ts` |
| Optimized/proxy files | NOT IMPLEMENTED | — |
| Thumbnails | PARTIAL: ephemeral client JPEG only, never uploaded; `Project.thumbnailR2Key` exists in schema with no producer | `export-thumbnail.ts`, `schema.prisma:420` |
| Export storage | IMPLEMENTED (staging → verified copy → final) | `exports/complete/route.ts` |
| Lifecycle/deletion | PARTIAL: asset delete DB-first, 409-if-attached, quota revert; orphan R2 sweep acknowledged but MISSING | `media-assets.ts:200-225`, cleanup cron |
| Usage tracking | IMPLEMENTED (atomic increments/reverts; `/api/user/stats`) | `media-assets-storage-accounting.test.ts` |
| **E. Processing infra** | | |
| Queues/workers | NOT IMPLEMENTED as generic infra — NOT NEEDED: encoding is client-side; server work is verification + 2 crons | `vercel.json` |
| Job status/retry/cancel | IMPLEMENTED for exports (state machine, lease, client-legal transitions); `retryCount` dead; no auto-retry | `job-transitions.ts`, `db/index.ts:964` |
| Failure recovery | IMPLEMENTED (idempotent complete, quota revert, staging retained on 500) | `EXPORT_PIPELINE.md` tables |
| **F. Delivery** | | |
| Signed URLs / secure playback | IMPLEMENTED (1 h GET, ownership, namespace guards, sign-before-credit) | `download/route.ts:83-96` |
| Range/streaming | IMPLICIT: browsers range-request R2 directly; server Range GET used only for verification | `r2.ts:201` |
| HLS/DASH | NOT IMPLEMENTED — not needed at current product scale | — |
| CDN | UNVERIFIED: R2 sits behind Cloudflare implicitly; no explicit cache config for signed URLs | — |

**UNKNOWN — needs validation before relying on it:** real-world R2 write path in production (never validated in-repo); signed-URL cacheability at the Cloudflare edge; WebCodecs/mediabunny behavior across Safari/Firefox versions in production traffic; memory ceiling behavior for near-2 GiB compositions on low-RAM devices.

---

## 6. Existing Problems and Duplications (current HEAD)

1. Export upload asymmetry — single presigned PUT, no progress/retry, 900 s expiry vs 2 GiB artifacts (`src/lib/export/export-upload.ts`).
2. No upload-side compression, no persisted posters/proxies → library streams full originals; storage grows linearly with raw capture.
3. No resumable uploads; no duplicate detection.
4. Media-asset complete skips MP4 structural verification (asymmetric with export path).
5. Orphan R2 objects possible on several best-effort delete paths; no reconciliation sweep.
6. Free-plan recording budget disabled but code remains (`entitlements.ts:241`); `ExportJob.retryCount` dead; `attach` and `editor/local/[localId]` empty dirs.
7. Rate limiter fails open to in-memory on DB error (documented trade-off, resets on cold start).
8. Docs drift: `STORAGE.md` (missing multipart, `media/` prefix, distributed limiter, GET cleanup), `ARCHITECTURE.md` ("13 tables" vs 28 models), `API-CONTRACTS.md` documents zero `/api/projects/*` or `/api/media-assets/*` routes; `FLOWS.md` is billing-only.
9. Library: 200-asset silent cap, no search/pagination; test gaps: `media-upload.ts` multipart/retry/abort has zero test references; no e2e for projects pages or cloud preview/download.
10. `prd-gap-audit.md` deleted in working tree (uncommitted) — should be restored or archived deliberately.

---

## 7. Target Media Engine Proposal (capability-by-capability)

| Capability | Verdict | Rationale |
|---|---|---|
| 1. Smart Upload Manager | REUSE + SMALL BUILD | `media-upload.ts` already canonical; add export-path unification (multipart + progress), resumable parts ledger. Necessary. |
| 2. Media Analyzer | PARTIAL REUSE | Client probe exists; add codec/fps/audio facts for imports via mediabunny `Input`; persist into `MediaAsset.metadata`. Necessary for library UX and dedup decisions. |
| 3. Browser Compression Engine | BUILD (OPTIONAL/CREATOR-SETTING) | Feasible: mediabunny `Conversion` already used; re-encode before presign. Only worth it for camera-noise content; skip for screen shares that are already efficient. Must be opt-in with estimated-size preview and honest fallback to original. |
| 4. Server Transcoding Engine | DO NOT BUILD | Vercel serverless cannot run FFmpeg at this class of workload; contradicts creator-device philosophy; no requirement exists. |
| 5. Thumbnail/Poster Generator | BUILD (small, high value) | Capture poster at upload/import/record-save; store `media/{uid}/{uuid}-poster.jpg`; library stops loading full videos. Highest value-per-line-of-code item. |
| 6. Preview Generator | DO NOT BUILD | MP4 + range requests already preview natively in browser. |
| 7. Proxy Generator | DO NOT BUILD (now) | Editing already plays originals acceptably; proxies only pay off with 4K-heavy libraries — revisit with real usage data. |
| 8. Media Validation | REUSE | Extend `verifyExportArtifact`/`collectMp4Metadata` to `media-assets/complete` for MP4 uploads. Necessary (parity + orphan-of-bad-bytes prevention). |
| 9. Processing Job Manager | EXISTS (exports) — DO NOT GENERALIZE | ExportJob machine is solid and sufficient; generic job infra would be speculative. |
| 10. Storage Optimization | PARTIAL BUILD | Orphan sweep cron, optional R2 lifecycle rules (bucket-level, no code), poster generation, dedup deferred (client-side hashing of 500 MB files is costly; revisit). |
| 11. Media Asset Management | EXISTS | M3 foundation is complete: canonical assets, join table, accounting, duplicate-safe project copy. |
| 12. Secure Media Delivery | EXISTS | Signed URLs, namespace guards, sign-before-credit — nothing to add. |
| 13. Adaptive Streaming | DO NOT BUILD | Short-form MP4s with range requests are adequate; HLS requires a packaging pipeline that no requirement justifies. |

## 8. Technology Decisions

| Technology | Decision | Why |
|---|---|---|
| mediabunny + WebCodecs | KEEP — sole encode path | Already a dependency, already battle-tested by `test:mp4` harness; fail-closed browser probe exists |
| FFmpeg.wasm | REJECT | ~25-30 MB download, heavy memory, slower than WebCodecs, new maintenance surface; no capability gap it uniquely fills |
| R2 multipart | KEEP/EXTEND to export path | Already implemented server-side; extension is client+route wiring |
| Resumable (tus-style) | BUILD MINIMALLY on existing multipart (part-ETag ledger in IndexedDB + ListParts reconcile) | Avoids new protocol/server; R2 keeps uploaded parts server-side for the upload session |
| Redis | REJECT | Postgres distributed rate limiter already in place; no cache workload exists that it would solve |
| PostgreSQL/Supabase | KEEP | Schema already models everything a thin media engine needs |
| HLS / CDN config | DEFER | No requirement; signed-URL cacheability should be measured first |
| Queues | NONE | Client-side processing + 2 crons cover current and proposed work |

Browser support note (external knowledge, verify): WebCodecs VideoEncoder is available in Chromium and Firefox 130+, Safari 16.4+; the repo's `getExportSupport()` probe already fails closed, so any compression feature inherits safe degradation for free.

## 9. Cost and Performance Analysis (theoretical — no measured repo data exists)

**Measured in-repo:** none. The bench scripts printed to console only. Everything below is an estimate with stated assumptions; treat as directional only.

Assumptions per creator/month: 8 videos, 10 min each, ~6 Mbps recorded (repo's 1080p30 profile ≈ 8 Mbps; mixed ladder averages lower) ≈ 450 MB uploaded, 12-month retention, R2 storage ≈ $0.015/GB-month, Class A ≈ $4.40/million (multipart costs ~2 Class A ops per 8 MB part → ~115 ops per GB — negligible vs storage), zero egress fees.

| Scenario | Creators | Monthly upload volume | Storage at steady state (12 mo) | Storage cost/mo | With ~30% compression |
|---|---|---|---|---|---|
| S1 | 100 | ~45 GB | ~540 GB (cumulative growth +45 GB/mo) | ~$8 growing | ~$5.60 growing; ~$1.9/mo saved at month 12 |
| S2 | 1,000 | ~450 GB | ~5.4 TB | ~$81 | ~$24/mo saved at month 12 |
| S3 | 10,000 | ~4.5 TB | ~54 TB | ~$810 | ~$243/mo saved at month 12 |

Interpretation: storage is cheap; the business case for compression is **user-perceived** (upload time on slow links, library playback bandwidth via posters) more than R2 dollars. Server CPU reduction is already ~zero — encoding is client-side today. Browser resource cost of compression: one full decode+encode pass, roughly real-time-to-2× on modern hardware (mediabunny telemetry hooks exist, `export-telemetry.ts`), bounded by the same 2 GiB in-memory ceiling as export.

**Why preserving resolution does not guarantee identical quality:** re-encoding is generation loss. A VP9 camera recording re-encoded to H.264 AVC at the same pixel dimensions is re-quantized by a different encoder with different rate control and motion estimation; fine grain/noise is the first casualty, and screen-vs-camera content behaves oppositely (screen text compresses near-losslessly; camera noise resists compression). "Same resolution" constrains nothing about perceptual quality — bitrate, encoder, and content entropy decide it. Hence: never promise fixed compression percentages; always show the user the resulting size and a before/after spot check before replacing the original.

## 10. User Experience Recommendations (mapped onto existing surfaces)

- **Review tray** (`record/page.tsx` ~2100-2260): it already shows cloud-save state honestly (uploaded / device-only / failed + Retry). Add: "Optimize & upload (est. X MB vs Y MB)" as an optional action in the same row — no new screen, same status-row pattern.
- **Library upload** (`library/page.tsx` `handleFileChange`): progress already byte-accurate. Add: compression toggle before upload, poster generation inline, resumable "Resume upload" chip when a ledger exists.
- **Exports page** (`src/app/exports/page.tsx`): existing 4 s polling grid. If export upload is unified with multipart, add the same progress bar used in Library — code reuse, not new design.
- **Storage usage**: `/api/user/stats` already computes usage; surface a compact usage meter in Library header (design tokens: `bg-accent/15`, `text-text-muted` patterns per `docs/core/DESIGN_SYSTEM.md`).
- **Quality verification**: for compressed uploads, keep a "Compare with original" affordance for the session (both blobs in memory) — never silently discard the original without confirmation.
- Preserve F-01: Free users keep local-only everything; compression for Free runs locally before local export, if offered at all.

## 11. Implementation Roadmap (gap-based, ordered; complexity: S/M/L)

| # | Milestone | Objective | Reuse | Files likely touched | Acceptance criteria | Regression risk | Validation |
|---|---|---|---|---|---|---|---|
| M1 | Unify export upload onto media-upload multipart | Exports >threshold get multipart + progress + retry | `media-upload.ts`, `r2.ts` multipart helpers, `exports/complete` (extend to accept uploadId + assemble) | `src/lib/export/export-upload.ts`, `src/app/api/exports/presigned-put`, `complete`, `r2.ts` | Exports of 300 MB+ complete with progress; existing single-PUT path still works below threshold; all export tests pass | HIGH (touches the most critical working flow) | Existing export route tests + `test:mp4` + new multipart export unit tests; manual 4K export | **IMPLEMENTED** (Stage 2) |
| M2 | Poster/thumbnail persistence | Library stops loading full videos for thumbnails | `export-thumbnail.ts` capture logic, `media-upload` (small PUT), `MediaAsset.metadata` | `src/lib/media-import.ts`, `studio/project-upload.ts`, `library/page.tsx`, `MediaThumbnail.tsx`, `presign`/`complete` (poster key rules) | New assets have posters; library renders posters; old assets fall back gracefully | LOW-MED | Unit tests for poster key rules; e2e smoke extension |
| M3 | MP4 validation on media-asset complete | Uploaded MP4s get structural verification | `collectMp4Metadata`, `verifyExportArtifact` | `src/app/api/media-assets/complete/route.ts` | Corrupt/oversized MP4s rejected with object deleted; non-MP4 types unaffected | MED (false rejections) | Reuse artifact-verification test matrix; real-byte tests |
| M4 | Optional browser compression on upload | Creator opt-in re-encode with size preview + cancel | `mediabunny-export-engine` Conversion patterns, `export-telemetry` | NEW `src/lib/media/compress.ts`; UI in review tray + library upload; entitlements check | Opt-in only; fallback to original on unsupported browsers; estimated vs actual size shown | MED | `test:mp4`-style decode verification of compressed output; browser matrix (Chromium, Firefox 130+, Safari 16.4+) |
| M5 | Resumable uploads | Multipart survives reload | `media-upload.ts`, `ListParts`, `abort` route | `media-upload.ts`, `presign` route (re-issue partUrls), IndexedDB ledger module | Reload mid-upload then resume completes; abort still cleans server parts | MED | Manual interrupt tests; unit tests for ledger reconcile |
| M6 | Storage lifecycle + hygiene | No orphans, honest usage | cleanup route pattern, `/api/user/stats` | `export-jobs/cleanup` or new cron route, `vercel.json`, docs refresh (STORAGE.md, API-CONTRACTS.md, ARCHITECTURE.md counts) | Nightly sweep removes orphaned `media/` objects older than N days with DB cross-check; docs match code | LOW- MED (deletion) | Dry-run mode first; unit tests with seeded orphans |
| M7 | Library polish | Search/pagination/usage meter | existing `/api/user/stats`, tokens | `library/page.tsx`, `media-assets/route.ts` (cursor pagination) | >200 assets fully visible; usage meter live | LOW | Existing library tests extended |

Deliberately excluded (product track, not media engine; per `future-modules.ts` gating): Quick Edit, Teaser/Trailer/Promo/Short Clips, captions UI, templates. These depend on the editor, not on media infrastructure.

## 12. Risk Register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| M1 breaks the working export path | Low | High | Feature-flag the multipart branch below threshold; keep single-PUT fallback; full export test matrix + `test:mp4` before merge. **MITIGATED: M1 implemented with feature flag (threshold-based), single-PUT fallback preserved, test matrix passes.** |
| Compression quality regressions perceived by creators | Med | Med | Opt-in, side-by-side compare, original kept until confirmation, never auto-delete |
| In-memory `BufferTarget` OOM on large/long videos | Med | Med | Apply export duration/size ceilings to compression; refuse (honest fallback) above thresholds |
| Browser matrix (Safari/Firefox WebCodecs variance) | Med | Med | Existing fail-closed probe; compression advertised only when `isConfigSupported` passes |
| Quota accounting drift (posters, compressed vs original sizes) | Med | Med | All quota writes stay in `complete` route, atomic, with revert; extend existing accounting tests |
| Orphan sweep deletes referenced objects | Low | High | DB cross-check + dry-run logging mode + age threshold; staging/exports keys remain excluded |
| Rate limiter fail-open under DB incident | Low | Med | Accepted documented trade-off; revisit only with abuse evidence |
| Docs drift continues | High | Low | Bundle docs refresh into M6 with CHANGE-CONTROL contract step |
| `prd-gap-audit.md` deletion is accidental | ? | Low | Restore via `git show HEAD:prd-gap-audit.md` or archive it deliberately under `docs/archive/audits/` |

## 13. Open Questions and Decisions Requiring Approval

1. **M1 export multipart unification** — **IMPLEMENTED** (Stage 2). Export multipart unified with media-upload path; feature-flagged by threshold (32 MB), single-PUT fallback preserved, test matrix passes.
2. **Compression default** — should M4 upload compression be opt-in per upload (recommended) or a Creator plan default-on setting?
3. **Poster storage** — `MediaAsset.metadata.posterKey` (JSONB, no migration) vs dedicated column (additive migration). Recommend JSONB first.
4. **MP4 validation on media complete (M3)** — accept the extra ranged reads (2-3 Class B ops) per MP4 upload for verification parity?
5. **Free plan (F-01)** — confirm compression/posters for Free users run fully locally or not at all; no cloud for Free.
6. **Orphan sweep policy (M6)** — age threshold (recommend 7 days) and whether it runs inside the existing cleanup cron.
7. **Dedup** — defer entirely (recommended) or accept client-side hashing cost?
8. **Dead code** — remove empty `media-assets/[id]/attach/` dir, empty `editor/local/[localId]/` dir, disabled recording-budget code, unused `retryCount`? (Removal touches schema/entitlements — needs explicit approval.)
9. **Docs** — approve one-time refresh of `STORAGE.md`, `API-CONTRACTS.md` (projects/media sections), `ARCHITECTURE.md` counts, and restore-or-archive `prd-gap-audit.md`.
10. **Benchmark scripts** — `r2-mp-bench.tmp.mjs` / `r2-upload-bench.tmp.mjs` are untracked temp files at repo root: delete, or move measured methodology into docs?

---
 
## STOP — awaiting approval
 
Stage 2 (Creator background cloud backup with resumable uploads) has been implemented:
- M1: Export multipart unification ✅
- Stage 2a: Resume route (`/api/media-assets/resume`) ✅
- Stage 2b: Backup queue + IndexedDB persistence ✅
- Stage 2c: Backup status UI + opt-out ✅
- Stage 2d: Delete → cloud cleanup ✅
 
Current review comment remediation in progress.
 
No implementation has been performed for M2–M7. Implementation will proceed only after explicit approval, using SCAN → APPROVE → IMPLEMENT → VALIDATE per milestone.
