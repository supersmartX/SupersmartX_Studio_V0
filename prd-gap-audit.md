# SupersmartX Studio — PRD Gap Audit (PRD v1.0)
Audited against codebase at commit d73cdfd (main). Method: 6 parallel read-only audits per module group, each verifying UI → hooks → lib → API → DB integration chains; key claims re-verified directly.

## Overall verdict
The platform is two products glued together at different maturity levels:

1. **Recording Studio (Module 01) + single-recording export + billing/auth** — genuinely production-grade. Deep hooks, recovery, entitlements, Paddle integration, rate limiting, optimistic export finalization.
2. **Project Editor path (Modules 02, 03, 07, 08, 09-editor, 11-editor, 12-editor)** — largely a façade. The editor UI is unreachable at runtime (wrong API routes), and a complete composition renderer exists but is dead code.

## Cross-module launch blockers (ranked)

1. **VideoEditor cannot load or save** — `VideoEditor.tsx:107-108,153` calls `GET /api/projects/{id}/media` and `GET/PUT /api/projects/{id}/composition`; only `media-assets/` and `compositions/` (GET/POST/DELETE, no PUT) exist. No rewrites. Every editor session 404s on load. Verified directly: route tree has no `/media` or singular `/composition`; no PUT handler.
2. **Editor export is a divergent silent WebM** — `renderExport` (VideoEditor.tsx:283-341) is a real-time canvas+MediaRecorder loop: no audio (muted source, no audio track captured), no transforms/captions/text/transitions/background, WebM not MP4, bypasses export jobs/entitlements/watermark/R2. The intended `renderCompositionToMp4` (composition-renderer.ts, full-spec MP4 via mediabunny) is imported (line 7) but never called anywhere.
3. **Recordings never reach the cloud** — `saveMasterToLinkedProject` (studio/page.tsx:168-190) writes a ProjectRecording row whose recordingId is a device-local IndexedDB id, r2Key null; bytes expire in 24h (recording-store.ts TTL). `lib/r2.ts uploadRecording`/`generateRecordingKey` are test-only dead code. "Recordings in media library" only true for manual re-uploads.
4. **Free-tier enforcement holes** — media-asset presign/complete routes have NO plan gate, storage quota, or usage accounting (500MB uploads for any Free user); Free 10-min/day recording budget is localStorage-only; watermark client-only on the Free local-export path.
5. **Exports never associate with projects** — `attachExportToProject` (projects.ts:365-393) has zero callers; `projectId` never enters ExportConfig; project page Export-references section is permanently empty. Schema + UI exist, producer missing.
6. **No account-deletion UI** — `api/user/delete` is fully built (Paddle-safe, tombstones) but no component calls it.
7. **Captions 0% user-facing** — model (CompositionCaption/CaptionStyle) + renderer (drawCaption) exist; no UI, no SRT import/export (zero `srt` hits), no 6 style presets. Transcription: speech-recognition.ts is teleprompter voice-follow only — do NOT advertise auto-captions.
8. **Creation modes all missing** — no Quick Edit/Teaser/Trailer/Promo/Short Clips anywhere; /create is a generic project launcher. Module 02 is paper-only.
9. **Templates missing** — only `future-modules.ts` 'planned' marker; yet projects page copy claims caption/template workspaces.
10. **Editor preview ≠ render spec** — preview is a bare object-contain `<video>` ignoring transforms/backgrounds/text/captions; violates the PRD core invariant.

## Per-module status summary

| Module | Status | Highlights |
|---|---|---|
| 01 Recording Studio | ~85% | Camera/screen/combo/teleprompter/recovery all real and strong. Gaps: no R2 upload of takes, metadata-only project save, 24h local TTL. Hidden-tab compositor fix verified coherent (worker ticker). |
| 02 Creation modes | 0% | No modes; shared editor broken; rival editor component (CompositionEditor.tsx) is dead code with a field-stripping timeline type. |
| 03 Video Editor | ~30% (UI unreachable) | Multi-track timeline model real (move/trim/split/zoom/save); missing framing layouts, text, captions, transitions UI, undo/redo, autosave, snapping, track add/visibility; API mismatch blocks everything. |
| 07 Captions | ~10% (model+renderer only) | No UI, no SRT, no presets, no preview. |
| 08 Templates | 0% | Planned marker only. |
| 09 Projects | ~70% backend / broken UX | CRUD/archive/duplicate/last-opened/owner-scoping solid; duplicate now also copies the composition row and media asset links; no Project-level concurrency guard; export refs never populated. |
| 10 Media Library | ~65% | Presigned R2, ownership, safe delete, type filter real; missing search, pagination (100 cap silent truncation), inline previews; dedupe race now guarded by @@unique(userId,r2Key) (P2002 → return raced asset); orphaned R2 bytes. |
| 11 Rendering | Studio path: yes; editor path: dead | Browser-only (mediabunny/WebCodecs, AVC). Studio single-recording path real; timeline renderer complete but never invoked. ~28.6-min/2GiB artifact ceiling; in-memory buffering OOM risk. |
| 12 Export | ~70% studio / ~20% editor | Presets, quotas, progress, cancel, history, authorized download real. Missing: retry, cancelled lifecycle state, format/quality selection, project association. Server-side entitlement enforcement strong (except storage + Free recording). |
| 13 Auth | ~95% | Registration/login/OAuth/sessions/recovery/lockout/scoping mature; 401 UX inconsistent on projects/exports/library. |
| 14 Billing | ~90% | Paddle integration unusually mature (reservations, idempotent webhooks, activation correlation, cancellation states). Holes: media-asset upload bypasses entitlements; storage limits dead config. |
| 15 Settings | ~40% | Display + billing links only; no editable profile/password change; preferences localStorage-only, not on /settings. |
| 16 NFRs | Good basics | Cleanup/streams/workers disciplined; a11y basics + responsive present; window.prompt/confirm crude. |
| 17 Data architecture | IMPLEMENTED | All PRD entities exist in schema with relations/cascades and are used (composition/versioning etc.). Producers for ProjectExportRef missing. |
| 18 UX states | Mostly good | Loading/empty/error/disabled/progress/confirm present on major surfaces; raw "Unauthorized" banners. |

## Workflow A feasibility (PRD §20)
Steps 1-7 (sign-in → record → review) work; step 6 now uploads the recording to R2 (presign + complete) before attaching its metadata. Steps 8-14 (open in editor, ratio/layout/background, clip+caption editing, preview) are blocked at editor load. Steps 15-19 (save → render → export → download → reopen) work only for the studio single-recording export path, not for edited timelines. **Workflow A fails today at step 8.**

## Dead code inventory (delete or wire)
- src/components/projects/CompositionEditor.tsx (546+ lines, only transition UI, never imported, divergent timeline type that strips captions/overlays on save)
- src/lib/composition-renderer.ts renderCompositionToMp4 (full-spec MP4 renderer, never called, untested)
- lib/r2.ts uploadRecording / generateRecordingKey (test-only)
- lib/projects.ts attachExportToProject (zero callers)
- lib/composition.ts applyFocal / getSafeAreaInset (zero callers)
- ExportJob.retryCount (schema-only)
- projects/[id]/page.tsx vestigial Media section reading never-populated project.mediaAssets
- VideoEditor unused imports: renderCompositionToMp4, createExportConfig, uploadCreatorExportToR2, verifyExportArtifact, assertExportSupported, compositionPlatformForAspect

## Suggested fix order (highest leverage first)
1. Fix VideoEditor API paths + add PUT to compositions route (unblocks the whole editor; hours, not days).
2. Wire VideoEditor export → renderCompositionToMp4 + export pipeline (audio, MP4, jobs, R2, entitlements).
3. Add plan/storage gate + usage accounting to media-assets presign/complete; wire UserStats.
4. Upload recordings to R2 on save-to-project (presign + complete reuse), confirm-then-clear local recovery.
5. Wire attachExportToProject into export completion (projectId into configJson).
6. Ship account-deletion UI against the existing route.
7. Then build captions UI + SRT, framing layouts, creation modes — in that order.
