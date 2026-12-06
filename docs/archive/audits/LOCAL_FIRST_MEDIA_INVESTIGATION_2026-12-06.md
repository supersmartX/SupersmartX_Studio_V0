# SupersmartX Studio — Local-First Media Import + Cloud Export Investigation

- Audit date: 2026-12-06
- Git HEAD: `757dc50` (main). Read-only; no code modified. Independent of the concurrent M1 work (files under `src/lib/export/export-upload.ts`, `src/app/api/exports/*`, `src/hooks/useExportPipeline.ts` excluded from stability claims).
- Method: direct source inspection + dedicated evidence sweep of editor media resolution, local persistence, and failure behavior.

---

## 1. Current workflow vs proposed workflow

### Current (verified in code)

```text
Signed-in, cloud project (Creator):
  import file ──► presign ──► PUT/multipart ──► /complete ──► attach ──► THEN editable
                 (timeline blocked on upload; Free gets 403, file not added)
  editing ──► preview streams from 1-hour R2 signed URLs (no re-sign loop)
  save ──► PUT composition; assertMediaOwnership rejects any clip whose
           mediaAssetId is not an owned MediaAsset row
  export ──► client render (sources re-fetched from R2) ──► staging PUT ──► verify ──► R2

Signed-in, single recording:
  record ──► IndexedDB (24h TTL) ──► render locally from blob ──► optional R2 upload
  (this path is ALREADY local-first, except save-to-project uploads the master)

Guest:
  record/import ──► local project, blobs INLINE in IndexedDB ──► full edit ──►
  local save ──► EXPORT BLOCKED (sign-in wall, VideoEditor.tsx:1597-1601)
```

### Proposed

```text
import ──► local bytes only (IndexedDB), editable immediately
editing/preview ──► local (blob URLs — same resolution layer as guests use today)
render ──► client-side, from local bytes (unchanged engine)
explicit cloud save ──► upload final output to R2 (existing presign/verify path)
optional: promote sources to R2 later (Creator) — deferred, never blocking
```

## 2. Implementation evidence (key files)

| Concern | Evidence |
|---|---|
| Import uploads immediately (signed-in) | `src/app/library/page.tsx:26,89+` (`uploadMediaToStorage`); `src/components/editor/VideoEditor.tsx:1194-1247` (cloud branch: presign → complete → attach → refreshMedia); `src/lib/media-import.ts:83-84` (Free 403 → "Cloud media uploads need a paid plan") |
| Free cannot add media to cloud projects | `src/app/api/media-assets/presign/route.ts:49-53` (F-01), `VideoEditor.tsx:1204-1211` (toast; file not added to timeline) |
| Cloud timeline sources resolve to 1 h signed URLs | `VideoEditor.tsx:347,446` (`mediaById` Map, `refresh()`), `src/lib/media-assets.ts:154-178` (`listMediaAssetsForProject` signs per request, TTL 3600, no cache, no re-sign loop) |
| Guest import stays local | `VideoEditor.tsx:1169-1192` (guest branch: no upload, blob → object URL) |
| Local projects store blobs inline | `src/lib/local-projects-store.ts:8-16,40-46,78-82`; store `local-projects` in `sxs-studio` v4 (`src/lib/studio-db.ts:19,52`); fail-loud save, no quota handling |
| Guest re-materialization after refresh | `VideoEditor.tsx:119-141` (`guestMediaToAssets`, object URLs), `493-510` (URL revocation sweep), `553-561` (blobs re-seeded on save) |
| Cloud save rejects un-backed sources | `src/lib/project-compositions.ts:411-421` (`assertMediaOwnership`), called from `upsertProjectComposition:446`; editor surfaces as `saveFailed` + toast (`VideoEditor.tsx:596-607`) |
| Render resolves via `signedUrl` (blob: for guests, https R2 for cloud) | `VideoEditor.tsx:1639` (`getAssetUrl`), consumer of the same `mediaById` |
| Render loads elements up front; audio fully decoded; output fully in RAM | `src/lib/composition-renderer.ts:471-483` (audio `fetch`→`arrayBuffer`→`decodeAudioData`; skipped only if >512 MB), `511-539` (all assets loaded before render), `553-562` (`Mp4OutputFormat({fastStart:'in-memory'})` + `BufferTarget`), `1618-1620` in VideoEditor (2 GiB mdat ceiling) |
| Missing-source behavior | Preview: "Media unavailable" placeholder tile, auto-retry on new URL (`PreviewCompositor.tsx:285-287,294-321,396-421`). Export: clip **silently skipped** (`renderer.ts:537-539,705` — console.warn only). Save (guest, evicted blob): fails loudly (`VideoEditor.tsx:557`) |
| Recording recovery lifecycle | `src/lib/recording-store.ts` (24 h TTL, read-time expiry), `src/lib/recording/chunk-store.ts` + `recovery.ts` (per-second chunk journal, adoption on next visit); quota probes only here (`preflight.ts:79-90`, `chunk-store.ts:205-206`) |
| Local export TTL | `src/lib/local-exports-store.ts` (7-day TTL, filtered at read) |
| No OPFS / File System Access API anywhere | grep across `src/`: zero hits for `showOpenFilePicker`, `createWritable`, `getDirectory`, `FileSystemHandle` |
| No `storage.persist()` for local projects | zero hits outside recording preflight |
| Guest export policy gate (not technical) | `VideoEditor.tsx:1597-1601` (sign-in redirect before render); contract test `src/__tests__/export-guest-gate.test.tsx:66-90` |
| No promote/convert local→cloud flow | grep `promote|convert` in src/app, src/lib: none |
| Export uploads only the output (already true) | `src/lib/export/export-upload.ts` (staging PUT of rendered blob); single-recording path renders from the local IndexedDB master |

## 3. Capability matrix

| Capability | Status |
|---|---|
| Local import + immediate editing (guest/local project) | ALREADY SUPPORTED (`VideoEditor.tsx:1169-1192`) |
| Local import for signed-in users | MISSING (every signed-in path uploads; Free is hard-blocked by F-01) |
| Local preview from blobs | ALREADY SUPPORTED (same `signedUrl` resolution layer; `blob:` URL) |
| Client-side render from local bytes | ALREADY SUPPORTED (single-recording path always; composition path proven by guest blob URLs) |
| Upload only the final output | ALREADY SUPPORTED (export upload is output-only by design) |
| Cloud-project save with un-uploaded sources | MISSING (`assertMediaOwnership`) |
| Deferred/promotable source upload | MISSING (no flow, no reference type, no promote UI) |
| Local persistence surviving refresh/tab close | SUPPORTED (IndexedDB re-materialization) — PARTIAL for durability: no `storage.persist()`, no eviction warning, browser may evict `sxs-studio` under pressure |
| Large-file local handling without excessive RAM | PARTIAL: preview/render stream sources via video elements (fine); render output + mixed audio fully in RAM (2 GiB ceiling, ~1.4 GB PCM per hour of timeline); guest blobs inline in single records makes large projects write-heavy |
| Long-session signed URLs (>1 h) | MISSING (no re-sign loop; affects cloud path today) |

## 4. Answers to the ten questions

1. **Can editing operate without uploading imports?** Yes for guest/local projects today, end to end. No for cloud projects: `assertMediaOwnership` (`project-compositions.ts:411-421`) makes every saved clip reference an owned MediaAsset, and import uploads unconditionally. The gap is one contract + one import branch, not an architecture rework.
2. **Which features require cloud-backed assets?** Cloud-project save (`assertMediaOwnership`), project attach endpoints, Media Library cloud listing, cross-device continuity, durability past browser eviction. Preview, editing, rendering, and output upload do NOT require them.
3. **Can the export pipeline render directly from local media?** Yes — technically proven: the single-recording export always renders from the IndexedDB master, and the composition renderer consumes `blob:` URLs for guests through the exact same `getAssetUrl` path cloud projects use. The guest export block (`VideoEditor.tsx:1597-1601`) is a policy gate, not a technical one.
4. **When a local source becomes unavailable?** Preview: placeholder tile, session continues, auto-retries if the source returns. Export: the clip is **silently skipped** with only a `console.warn` — the render "succeeds" without it. Save: fails loudly for evicted guest blobs. TTL expiry (recordings 24 h, local exports 7 days) is enforced at read time. This silent-skip behavior must be surfaced before local-first makes missing sources more common.
5. **Large files without excessive RAM?** Preview and editing: yes (browser streams video elements). Render: source streaming is fine, but output is fully buffered (`BufferTarget`, `fastStart: 'in-memory'`), audio is fully decoded to PCM (~1.4 GB/hour of timeline at 48 kHz stereo), and all assets stay loaded simultaneously. Local-first does not change this — it equals the current cloud path, minus one redundant full network fetch of each audio asset.
6. **Browser compatibility?** No OPFS or File System Access API is used; IndexedDB blobs and `blob:` URLs work across all supported browsers. Risks are durability, not compatibility: Safari private-mode IndexedDB is ephemeral; iOS Safari evicts unpersisted origin storage aggressively; WebCodecs (export) and its existing fail-closed probe are unchanged.
7. **Modules needing changes?** `VideoEditor.tsx` (import branch eligibility + local-source state), `local-projects-store.ts` (split blob store, quota/persist), `project-compositions.ts` (permit and mark un-backed sources), `media-assets` attach flow (deferred promote), Library/projects UI (pending-upload surfaces), optionally a re-sign loop for cloud sessions. No Prisma migration is required if un-backed sources are expressed inside the existing timeline JSONB.
8. **Does it reduce upload waiting?** Yes, materially. Today a cloud-project import blocks the timeline until presign→PUT→complete finishes (a 450 MB file on a 10 Mbps uplink ≈ 6 minutes before the first edit). Local-first removes that wait entirely; the only remaining upload is the final output at explicit cloud-save time — and for the single-recording journey, that is already the case.
9. **Risks per segment?** Guests: larger device footprint with zero durability protection (eviction = permanent loss, undetected). Free: strictly positive — local-first *is* F-01, and it unlocks editing Free users currently cannot do in cloud projects; risk is expectation-setting that device storage is not backup. Creator: the save-contract change (un-backed sources) is the real risk surface, plus billing perception if source uploads are deferred indefinitely (storage accounting only fires on actual upload).
10. **Incremental without disruption?** Yes. Stages 1 and 3 touch no server contract at all; only Stage 2 touches `assertMediaOwnership`, and it can be gated additively (new optional timeline field + composition metadata flag), leaving existing timelines and saves byte-compatible.

## 5. Recommended architecture (staged, minimal)

- **Stage 1 — Local-first import for signed-in users (no server changes).** Extend the existing guest import branch (`VideoEditor.tsx:1169-1192`) to signed-in users as a "keep on device" option; guest policy gates unchanged. Free users gain local editing; F-01 is untouched because nothing uploads.
- **Stage 2 — Deferred source upload for cloud projects (Creator-only, the only contract change).** Allow timeline clips to carry a client-local source reference (no `mediaAssetId`) marked in the composition; `assertMediaOwnership` permits un-backed clips only when the composition flag declares them; the editor shows a "2 sources on this device" pending state with an explicit "Back up sources to cloud" action that runs the existing upload path and rewrites ids in place. No migration (flag lives in existing JSONB).
- **Stage 3 — Local media store hardening.** Move media blobs out of inline `LocalProject.media[]` into a dedicated blob store keyed by content id (today one save rewrites every blob in the row); request `navigator.storage.persist()`; surface quota (`storage.estimate` pattern already exists in `recording/preflight.ts:79-90`); explicit eviction warning.
- **Stage 4 — Promote local project → cloud project.** Bulk Stage-2 upload + attach + id rewrite, reusing `uploadMediaToStorage`, `attach` endpoints, and `duplicateProjectForUser`-style transactional patterns.
- **Stage 5 (optional, defer) — OPFS for multi-GB sources** only if Stage 3 quota data shows IndexedDB pressure; no File System Access API (not needed; picker already solved by `<input type=file>`).

## 6. Performance and storage trade-offs

- Upload wait: removed from the critical path (minutes → 0 at import); deferred upload still costs the same bytes later unless the user never cloud-saves — a pure win for edit-only sessions and for Free (who could not upload at all).
- Editing bandwidth: preview reads local blobs instead of 1-hour R2 signed URLs; eliminates the >1 h session breakage (expired signature with no re-sign loop) as a side effect for local-first sessions.
- RAM: unchanged versus today (output-buffered render is pre-existing); local sources actually remove one redundant full fetch per audio asset.
- Device storage: grows unbounded with no persist/eviction protection today — Stage 3 is a prerequisite for trust, not polish. Duplication: an eventual promote uploads bytes already on device (fine; source of truth stays R2 after promote).
- Server: zero new infrastructure; all flows reuse existing presign/complete/attach/verification.

## 7. Migration stages and regression risks

| Stage | Regression risk | Mitigation |
|---|---|---|
| 1. Signed-in local import | Low — additive UI branch; existing upload path untouched | Guest/Free/Creator gates tested per segment; F-01 server checks untouched |
| 2. Un-backed sources in cloud saves | **Highest** — touches composition save contract and `assertMediaOwnership` | Flag-gated; timelines without the flag behave byte-identically; extend `project-compositions.test.ts` + `video-editor-save-race` tests; explicit pending-sources UI; export must refuse (or warn loudly) on un-backed sources rather than silent-skip |
| 3. Blob store split | Medium — data migration of existing local projects | Read-time fallback to inline `media[]` for old rows; fail-loud save semantics preserved |
| 4. Promote flow | Low-Medium — reuses proven upload/attach paths | Transactional id rewrite with verification; interruption leaves project local (idempotent retry) |
| Cross-cutting: silent-skip exports | Medium — becomes more likely as local sources multiply | Render should report skipped clips to the user (existing `loaded` map already knows) before any Stage 2 ship |

---

**No code was changed. Awaiting explicit approval before any implementation.** Recommended first increment: Stage 1 + Stage 3 (no server contract changes), with Stage 2 as a separately approved change after its contract design is reviewed.
