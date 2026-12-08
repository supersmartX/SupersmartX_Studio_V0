# SupersmartX Studio — UX Flows & Screen-by-Screen Wireframe Requirements

**Basis:** Information Architecture v1.0 · **Status annotations:** verified against the codebase. Each screen lists its wireframe requirements first, then the current implementation status with file:line evidence.

> **Scope of this document.** This is a forward-looking gap analysis written when the workspace modules were placeholders. Sections §1–§12 below still describe several workspaces as missing (Editor, Projects, Library, Exports, Settings, and the Create wizard) and carry line references that have since moved. **For what is actually built today, use `core/IA.md` and `core/COMPONENTS.md`, which are maintained against the code.** Treat the gap tables here as a backlog, not as a description of the product.

Legend: [PRESENT] implemented and wired · [PARTIAL] exists but incomplete — gap named · [MISSING] not built.

---

## 0. Application-level findings that affect every screen

> **Status of the findings below (re-checked against the current code).** G1 is **resolved**: `/studio/editor` redirects to `/studio` and `/studio/editor/[projectId]` gates with `auth()` — a device project opens in guest mode, a cloud project shows `SignInPrompt`. G3 is **resolved**: `media_asset_user_r2_key_unique` now enforces uniqueness. G4 is **resolved**: `duplicateProjectForUser` copies the composition and media links. G6 is **resolved**: `INVALID_RECORDING_R2_KEY` rejects a foreign prefix. G8 is **resolved**: `CompositionEditor`, the legacy navs and `PlaceholderWorkspace` are gone. G2, G5, G7 and G9 remain listed as one-off audit notes; verify each against the current file before acting on it.

| # | Finding | Evidence | Action before further implementation |
|---|---|---|---|
| G1 | `/studio/editor` and `/studio/editor/[projectId]` have no auth guard; anonymous users see raw "Failed to load projects" API errors | `studio/editor/page.tsx:28`, `[projectId]/page.tsx:21-33`; middleware matcher is `/api/*` only (`middleware.ts:64-66`) | Add session gate (redirect to sign-in) like `settings/page.tsx:15-16` |
| G2 | Dead link `/auth/login?callbackUrl=/library` — route does not exist | `library/page.tsx:251`; `src/app/auth/` has only `reset-password` | Point to the AuthModal flow or add the route |
| G3 | `MediaAsset` idempotency claimed "by (userId, r2Key)" but no unique index exists; racing `/complete` calls double-count quota | `media-assets.ts:55-79` (P2002 catch), `schema.prisma:495-518` (no `@@unique`) | Add `@@unique([userId, r2Key])` + migration |
| G4 | `duplicateProjectForUser` copies recordings + export refs but NOT the composition or media links — duplicated projects open empty in the editor | `projects.ts:267-333` | Copy `ProjectComposition` + `ProjectMediaAsset` on duplicate |
| G5 | Editor page reads `data.project.title`; API returns `name` — export filenames always fall back to `'composition'` | `studio/editor/[projectId]/page.tsx:30` vs `projects/[id]/route.ts` GET | Read the correct field |
| G6 | `attachRecordingToProject` accepts an unvalidated client `r2Key` (no `media/{userId}/` namespace check, unlike every other upload path) | `projects/[id]/recordings/route.ts:23`, `projects.ts:352` | Validate namespace server-side |
| G7 | Stale doc: `prd-gap-audit.md:44` still says recordings save "metadata only"; the code now uploads to R2 | `studio/page.tsx:252-296` | Update or delete the stale line |
| G8 | Orphaned legacy navs `IconRail.tsx`, `CompactNavMenu.tsx` + unused `PlaceholderWorkspace.tsx`, unused `CompositionEditor.tsx` (378-line duplicate timeline), unused `InspirationLoader.tsx` under `components/editor/` | grep: no importers | Delete dead code (rule 11: no duplicate pages/implementations for the same function) |
| G9 | Library delete-dialog copy ("removes it from storage and all project links") contradicts the API, which refuses deletion of attached assets (409) | `library/page.tsx:154` vs `[id]/route.ts:31-35` | Fix the copy to "detach first" semantics |

---

## 1. Navigation map (IA §1–2, §7)

```mermaid
flowchart LR
  subgraph Shell["Application shell · auth · global workspace"]
    RAIL[AppRail · collapse toggle · mobile drawer]
    TOP[AppTopBar]
    CMD[CommandBar ⌘K]
  end
  RAIL --> H[Home /home]
  RAIL --> S[Record /studio]
  RAIL --> E[Editor /studio/editor]
  RAIL --> C[Create /create]
  RAIL --> P[Projects /projects]
  RAIL --> L[Library /library]
  RAIL --> X[Exports /exports]
  RAIL --> ST[Settings /settings]
  E --> EP["Editor workspace /studio/editor/[projectId]"]
  P --> PD["Project detail /projects/[id]"]
```

**Wireframe requirements (rail):** exactly 8 destinations in IA order, Settings in a secondary section; collapse toggle (desktop) with persisted state; mobile drawer carries the same full set with focus trap, Escape, scrim; active state per route (`exact` for /home, /studio; `prefix` for the rest); no destination outside this list, ever.

**Current status:** [PRESENT] — `nav.ts:28-114` matches IA verbatim; drawer is full parity (`AppRail.tsx:209-249`); collapse persists via localStorage. [PARTIAL] only: toggle says "Collapse sidebar" not "Collapse navigation" (AppRail.tsx:236-240); Editor reuses the Create icon (nav.ts:48,57); a `G R` shortcut is declared but unimplemented (nav.ts:41).

---

## 2. Primary user journeys (IA §5)

### Flow A — Record a video (journey: Home → Record → Review → Save to Project → Editor)

```mermaid
flowchart TD
  H[Home] -->|Quick action: Record| STP[Record /studio: pick source]
  STP --> DEV[Configure devices + options]
  DEV --> CAP[Record: pause / resume / stop · timer · recovery backup]
  CAP --> REV{Review}
  REV -->|Retake| CAP
  REV -->|Save to project| ASSOC[Associate with project]
  ASSOC --> UPL["Upload status: cloud (Creator) or on-device (Free)"]
  UPL --> OPEN[Open in Editor → /studio/editor/projectId]
  OPEN --> ED[Editor workspace]
```

### Flow B — Edit existing video (Library → media → Create Project → Editor)

```mermaid
flowchart TD
  L[Library /library] --> M[Select media asset]
  M --> ATT[Add to project]
  ATT --> PJ[Project detail]
  PJ --> ED[Open in Editor]
  M2["(alternate) Create /create: pick mode → select/create project → choose media"] --> ED
```

### Flow C — Export lifecycle (Editor → Export → Processing → Completed → Download)

```mermaid
flowchart TD
  ED[Editor: Export action] --> PRE["Pre-flight: plan entitlements, duration, resolution, browser codec support"]
  PRE --> ENC[Render composition → MP4 + verify bytes]
  ENC -->|Free plan| LOC[Local library save + download · watermark]
  ENC -->|Creator| JOB[Export job: pending → encoding → uploading → finalizing]
  JOB --> DONE[Completed → MediaAsset + ProjectExportRef registered]
  DONE --> X[Exports page: status, details, download]
  JOB --> FAIL[Failed → visible status + retry path]
```

### Flow D — Project lifecycle

```mermaid
flowchart TD
  C1[Create project — from Home / Create / Projects] --> PD[Project detail]
  PD --> A1[Record → /studio?project=id]
  PD --> A2[Add media: upload or attach from library]
  PD --> A3[Open Editor → composition]
  PD --> A4[Export history → /exports]
  PD --> A5[Rename · Duplicate · Archive · Delete]
  A5 --> DUP[Duplicate: full fidelity — composition + media links copied]
  A5 --> DEL[Delete: confirm dialog, ownership-checked]
```

**Journey status:** Flow A [PARTIAL] — save-to-project and Open-in-Editor are reachable **only when /studio was opened with `?project=<id>`** (`studio/page.tsx:106-155`); there is no in-studio project picker, and "Open in Editor" renders regardless of whether a take was saved (`page.tsx:1766`). Flow B [PARTIAL] — attach exists only from the project side (`projects/[id]/page.tsx:140-172`); the Library page has no "add to project" action. Flow C [PRESENT for the happy path; PARTIAL overall] — in-flight jobs never appear on /exports and there is no retry (see §8 below). Flow D [PARTIAL] — duplicate drops composition + media links (G4).

---

## 3. Screen: Home — `/home` (IA §3.1)

**Wireframe requirements**

- Header: workspace title, account controls (from shell).
- Quick actions row: **Record**, **Import**, **New Project**, **Continue editing** — each a single tap to its entry point.
- Recent projects: cards from real data (project name, updated date, thumbnail where available) → click opens project detail.
- Render the recent-project list once; do not repeat it beside Recent activity.
- Recent activity: latest recording / edit / export events.
- Workspace status: storage used + plan usage (from `/api/user/stats`).
- States: loading skeletons; signed-out state offering sign-in; empty states ("No projects yet — create one") that are honest, never masking auth errors.
- Home is an entry point: no module management, no product marketing grid.

**Current status:** [PARTIAL] — Home shows one combined recent-project list for cloud and device projects, recent exports, workspace status, and direct Record/Create/Import/Projects actions. Create's Open Project action routes to `/projects`, where both account and device projects are available; Create no longer repeats the recent-project list.

---

## 4. Screen: Record — `/studio` (IA §3.2)

**Wireframe requirements**

- **Recording setup region:** three distinct source choices — Camera, Screen, and Screen + Camera; camera and microphone device controls; browser-native screen, window, or tab picker; recording preferences (countdown, mirror, recording format). Teleprompter display is an explicit opt-in control, not a capture mode.
- **Interactive device sharing:** out of scope. Studio supports browser-native webcam and screen/window/tab capture, with optional webcam overlay; it does not provide desktop mouse or keyboard control. Do not imply native control or future availability.
- **Capture region:** full-bleed preview (composed canvas for Camera+Screen), transport controls Record / Pause / Resume / Stop, live timer, recovery-status line ("backed up in this browser", real states only).
- **Review region:** playback with play/pause/seek/restart/sound; Retake returns to setup in the same capture mode and never auto-starts; Delete (confirm); **Save to project**; **upload and recovery status** persisted in the tray (cloud-saved vs on-device vs upload-failed); **Open in Editor** offered as the post-save step.
- Project association must be reachable **without** a deep link: a project picker in review, pre-selecting `?project=` when present.
- Mobile: recording controls remain accessible; preview occupies main screen.

**Current status:** [PARTIAL]
- Setup: source / camera / mic / screen-source / preferences all [PRESENT] (`TransportBar.tsx:576-624`, `useStudioCamera.ts`, `page.tsx:1080-1103, 1690-1715`).
- Modes Camera / Screen / Screen + Camera [PRESENT] (`TransportBar.tsx`).
- Teleprompter [PARTIAL]: scroll, voice follow, Free 3-min/session cap, screen-share suppression, and script-end auto-stop are supported; the canvas overlay is shown only after the user enables **Show teleprompter**. Teleprompter-only capture is not a mode.
- Review playback [PRESENT] (`ReviewPlayer`); Retake returns to setup and requires explicit Record to begin another take.
- Save to project [PARTIAL] — real R2 upload + MediaAsset + ProjectRecording with r2Key (`page.tsx:234-325`) but URL-gated (no picker).
- Upload status [PARTIAL] — real upload, surfaced only as a transient toast; review tray still says "Saved in this browser" after cloud upload (`page.tsx:2066`).
- Recovery status [PARTIAL] — recovery sink end-to-end [PRESENT] but status line unmounts at review (`page.tsx:1932`).
- Open in Editor [PARTIAL] — link exists (`page.tsx:1766`) but static, not post-save, param-gated.

---

## 5. Screen: Editor picker — `/studio/editor` (IA §3.3)

**Wireframe requirements**

- Grid/list of projects (name, updated date) → click opens `/studio/editor/[projectId]`.
- Loading / empty ("No projects yet" + Create CTA) / error states; **signed-out users get a sign-in prompt, not a raw API error** (G1).
- Breadcrumb back to Projects / Home.

**Current status:** [PRESENT] — `studio/editor/page.tsx:20-62`, cards link to the editor (`:60`). [PARTIAL] only: no auth gate (G1).

---

## 6. Screen: Editor workspace — `/studio/editor/[projectId]` (IA §3.3)

**Wireframe requirements — target layout**

```
┌──────────────────────────────────────────────────────────────────────┐
│ Toolbar: project name · save status · Undo · Redo · Preview · Export │
├───────────┬──────────────────────────────────────┬───────────────────┤
│ Left panel│ Video canvas                          │ Inspector tabs:   │
│ · Project │  · preview (all clips at playhead,    │ · Framing         │
│   assets  │    transforms applied — preview =     │ · Templates       │
│ · Media   │    export)                            │ · Text            │
│ · Uploads │  · playback controls                  │ · Media           │
│ · Clips   │  · canvas controls (ratio, zoom)      │                   │
├───────────┴──────────────────────────────────────┴───────────────────┤
│ Timeline: toolbar · ruler · playhead · video / audio / caption tracks│
│           clip properties · zoom · track management                  │
└──────────────────────────────────────────────────────────────────────┘
```

**Requirements by region**

- **Toolbar:** project name [required]; persistent save-status indicator (dirty/saving/saved/conflict — not just the button label); Undo, Redo with full history; Preview action; Export action; Render may be fused with Export but must never be advertised separately.
- **Left panel:** project assets (all MediaAssets attached to the project), uploads (upload from inside the editor), project clips (clips currently on the timeline).
- **Canvas:** preview must composite every visible clip at the playhead **with transforms applied** (preview = export); ratio switcher 16:9 / 9:16 / 1:1 / 4:5; background rendering (solid/gradient/blur/image) visible in preview.
- **Inspector — Framing tab:** layout picker (Solo, Split, PiP, Trio, Centered, 16:9 Clip), ratio, per-element position, crop & scale, spacing/padding, corner radius, background.
- **Inspector — Templates tab:** layout presets, caption presets, title presets; application must not overwrite unrelated content.
- **Inspector — Text tab:** add text, typography, color, alignment, position, duration.
- **Inspector — Media tab:** asset properties for the selected clip (current clip fields + transform editing).
- **Timeline:** video + audio + **caption** tracks; toolbar (split at playhead, delete, duplicate, add track); ruler + draggable playhead + click-seek; clip properties; zoom 0.5–3×; track management (add/rename/mute/hide/reorder/delete); undo-aware edits; autosave with optimistic version (409 → conflict UI).
- **Framing mode vs Editor mode** must differ functionally: Framing = layout/crop/background/position on the canvas; Editor = timeline + inspector.
- Mobile: inspector becomes a bottom sheet, timeline gets touch controls, canvas keeps main screen — no capability removed.

**Current status**

- Routes [PRESENT]; two-mode toggle exists but Framing mode is a decorative safe-area stub (`VideoEditor.tsx:434-435, 473`).
- Toolbar: name [PRESENT], Export [PRESENT with progress/cancel/verification], save-status [PARTIAL] (button label only, `:440`), **Undo [MISSING], Redo [MISSING], Preview [MISSING]**; ratio lives in toolbar [PRESENT] (`:437`).
- Left panel [MISSING] — media list is a right-column section (`:531-553`); uploads delegated to project page (`:534`).
- Canvas: playback [PRESENT] (`:252-299`), preview [PARTIAL] — **single clip only, transforms ignored on screen but applied by the MP4 renderer (`composition-renderer.ts:544`)** — preview ≠ export; background not rendered in preview.
- Inspector tabs [MISSING] — flat inspector with clip fields only (`:502-528`); Framing/Templates/Text tabs [MISSING]; caption/text UI [MISSING] although the data model (`TextOverlay`, `timeline.captions`) and the renderer support both (`project-compositions.ts:82-92`, `composition-renderer.ts:569-573`).
- Framing layouts Solo/Split/PiP/Trio/Centered/16:9 Clip [MISSING] — zero occurrences in src; no layout field on timeline/clip.
- Timeline: video/audio tracks [PRESENT], ruler/playhead/seek [PRESENT], clip props + drag/trim [PRESENT], zoom/scroll [PRESENT]; **caption track [MISSING]**, timeline toolbar [PARTIAL] (split/delete live in inspector), **track management [MISSING]** (`muted` only read during playback, `:236,248`).
- Save/versioning [PRESENT] — PUT with expectedVersion + 409 conflict UI ("Reload latest").
- Mobile: no editor-specific adaptations yet.

**Verdict:** roughly one-third of §3.3 exists; the framing half (layouts, framing tab, background UI, preview compositing) and the text/caption UI are unbuilt. Undo/redo is a prerequisite for most of it.

---

## 7. Screen: Create — `/create` (IA §3.4)

**Wireframe requirements**

- Mode picker: **Quick Edit · Teaser · Trailer · Promo · Short Clips** — five real cards with descriptions.
- Per-mode wizard (shared skeleton): 1) select mode → 2) select existing project or create new (named) → 3) choose source media (from library or upload) → 4) configure initial settings (aspect ratio, template, duration target for Teaser etc.) → 5) open the shared editor at `/studio/editor/[projectId]` with the mode recorded in project metadata/kind.
- All five modes must land in the same editor; no per-mode export pipeline.

**Current status:** [MISSING as specified] — the page is three link cards (Studio / Library / Projects) + a generic "New Project" that auto-creates `Untitled Project <date>` and redirects to project detail, never into the editor (`create/page.tsx:20-55, 72-78`). No mode names exist anywhere in src. Shared-editor substrate exists and is mode-agnostic (rule 3 satisfied structurally), but the workflows are not walkable.

---

## 8. Screen: Projects — `/projects` and `/projects/[id]` (IA §3.5)

**Wireframe requirements**

- **List:** project cards (name, status, updated), filter by status, Create with user-supplied name.
- **Detail — sections:** Overview/Information (name, status, description, timestamps) · Media assets (upload + attach-from-library + detach) · **Recording references (server-persisted ProjectRecording rows, not just local IndexedDB takes)** · Composition (embedded editor or link — one canonical composition) · Export history (from `project.exportRefs`, deep-linking to /exports).
- **Detail — actions:** Open Editor · Record (`/studio?project=`) · Rename · Duplicate · Archive (one-click) · Delete (confirm).
- Duplicate must be full-fidelity: composition + media links copied (G4).

**Current status:** [PARTIAL]
- List [PRESENT] incl. rename/duplicate/archive-restore/delete wired (`projects/page.tsx:60-127`); rename uses `window.prompt` (crude, works).
- Detail: overview [PRESENT] (`:345-381`); media [PRESENT] but **two redundant "Media"/"Media assets" sections render the same data** (`:395-430` vs `:466-530`) — merge; recording references [PARTIAL] — lists only local IndexedDB recordings (`:128-141`), persisted server refs fetched by `getProjectForUser` (`projects.ts:189-199`) are never rendered; composition [PRESENT] via embedded VideoEditor (`:388-392`); export history [PRESENT] (`:533-556`).
- Actions: Open Editor [PRESENT] (`:334`), Record [PRESENT] (`:337-339`), Rename [PRESENT], Duplicate [PRESENT but drops composition/media — G4], Archive [PARTIAL — only a status `<select>` value; the dedicated archive API path is never called], Delete [PRESENT].
- Dead code: `components/projects/CompositionEditor.tsx` (unused duplicate timeline editor — G8).

---

## 9. Screen: Library — `/library` (IA §3.6)

**Wireframe requirements**

- Filters: All Media · Videos · Audio · Images · **Recordings** · **Uploaded Assets**.
- Asset card: **thumbnail/preview**, filename, type, duration, resolution, file size, upload status, **project association**, date added.
- Actions: Preview · **Add to project** (project picker → `POST /api/projects/[id]/media-assets`) · **Use in editor** (creates/opens a project with the asset) · Download where authorized · Delete when safe (with accurate copy: attached assets must be detached first).
- States: loading, empty per filter, upload progress/failure, signed-URL failure fallback.

**Current status:** [PARTIAL]
- Route + real list [PRESENT] (`library/page.tsx:64`).
- Filters [PARTIAL]: All/Video/Image/Audio (+ a spec-external "Generated") — **Recordings and Uploaded Assets missing**; distinguishable via `metadata.source` but never surfaced (`:23-29, 83, 149`).
- Attributes [PARTIAL]: filename/type/size/duration/dims/date [PRESENT] (`:277-292`); **preview thumbnails [MISSING]** (icons only, though per-asset signed URLs are available), upload status [MISSING], project association [MISSING].
- Actions [PARTIAL]: preview-Open [PRESENT] (`:156-170`), safe delete [PRESENT] (`[id]/route.ts:31-35`); **add-to-project [MISSING]** (endpoint exists, unused from Library), **use-in-editor [MISSING]**, **download [MISSING]** (`/api/download` supports only exportId).
- Copy contradiction G9; dead `/auth/login` link G2.

---

## 10. Screen: Exports — `/exports` (IA §3.7)

**Wireframe requirements**

- Filters: All · Processing · Completed · Failed · **Cancelled**.
- List rows reflect **real backend job status**; in-flight `ExportJob`s must appear (pending/encoding/uploading/finalizing) with live progress — never fake progress, never client-simulated completion.
- Details: project, output format, resolution, file size, render status, download, retry, delete.

**Current status:** [PARTIAL]
- Route + real DB-backed list [PRESENT] (`exports/page.tsx:66`, `api/exports/route.ts`); statuses are genuinely stored — no fake progress [PRESENT].
- Filters [MISSING]; deeper: `Export.status` defaults `completed` and **no `cancelled` status exists** in the state machine (`types/db.ts:3`); in-flight jobs (ExportJob table) are invisible on this page and `GET /api/export-jobs/[id]/status` is called by **no UI**; no polling (manual Refresh only).
- Details [PARTIAL]: status/resolution/format/size/date [PRESENT] (`:161-168`); project association [MISSING] (schema has `projectRefs`, API omits it — `api/exports/route.ts:14-25`).
- Download [PRESENT] (`:76-93,180`); delete [PRESENT] (`:95-113,181`); **retry [MISSING]** (no endpoint, no button).

---

## 11. Screen: Settings — `/settings` (IA §3.8)

**Wireframe requirements**

```
Settings
├── Account: Profile (view + edit name) · Security (password change, sessions)
├── Recording Preferences: camera · microphone · defaults
├── Editor Preferences: default canvas ratio · editing preferences
├── Export Preferences: default resolution · default format · quality
└── Subscription & Billing: current plan · usage · upgrade · billing management
```

**Current status:** [PARTIAL] — an account+billing page; three of five subsections absent.
- Account/Profile [PRESENT, read-only] (`SettingsClient.tsx:60-80`); **Security [MISSING]**.
- **Recording Preferences [MISSING]** — no camera/mic/defaults UI; nav copy advertises "preferences" that don't exist (`nav.ts:98`, `CommandBar.tsx:129` — rule 12 violation).
- **Editor Preferences [MISSING]** · **Export Preferences [MISSING]**.
- Subscription & Billing [PARTIAL, strongest]: plan badge/status/term dates [PRESENT], upgrade via PricingModal [PRESENT], period-end cancellation [PRESENT], billing history [PRESENT] (`/billing`); **usage [MISSING]** — `/api/user/stats` returns downloads/uploads/storage and entitlements but the component renders only plan dates (`:31`).
- Danger zone with account deletion [PRESENT, two-step confirm].

---

## 12. Priority of gaps (what to close before polishing anything else)

> The Editor shipped as a **single-canvas, no-timeline editor** (`components/editor/VideoEditor.tsx`, `lib/editor/`, `project_compositions`), not as the timeline described in §6. Everything below that assumes a timeline is superseded; read §6 as the original requirement, not the plan.

1. **Editor core (§6):** the timeline/framing half of §6 is no longer the target — the shipped canvas model replaces it. Remaining parity work is tracked against `/studio/editor/[projectId]` directly.
2. **Create workflows (§7):** `/create` does not exist as a route; creation starts from `/studio` (`StudioLanding`), so this item is superseded.
3. **Project association tail (§4):** in-studio project picker on review; post-save Open in Editor; persistent upload/recovery status in the review tray.
4. **Exports truthfulness (§10):** surface in-flight jobs, add polling, add retry + cancelled status, include project association in `/api/exports`.
5. **Library actions (§9):** add-to-project + use-in-editor + thumbnails + Recordings/Uploaded filters.
6. **Home personalization (§3):** recent projects + usage status via existing APIs.
7. **Settings subsections (§11):** recording/editor/export preferences (persisted via the existing settings store), usage display, security.
8. **Global corrections (§0 G1–G9):** auth gates on editor routes, dead `/auth/login` link, `MediaAsset` unique index, duplicate-project fidelity, `title` vs `name`, `r2Key` namespace validation, dead code removal, copy fixes.
