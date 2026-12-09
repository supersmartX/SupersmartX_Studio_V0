# SupersmartX Studio Unification Proposal

**Objective:** Simplify and strengthen SupersmartX Studio into one consistent, reliable creative workspace with unified Record/Edit modes sharing the same shell, navigation, layout, and panel architecture — while strictly limiting the editor to 7 approved capability areas and fixing recording reliability, autosave, and mobile UX issues.

---

## 1. Scope Lock (Non-Negotiable)

### Approved Editor Capability Areas (7 Only)

| # | Area | Current Location | Action |
|---|------|------------------|--------|
| 1 | **Top Bar** | `EditorWorkspaceHeader` | Keep, unify with recording header |
| 2 | **Media Panel** | `MediaTab` in `InspectorTabs` | Keep as inspector panel |
| 3 | **Preview** | `PreviewCompositor` + `Canvas` | Keep, already shared |
| 4 | **Playback** | `TransportBar` (editor) | Unify with recording `TransportBar` |
| 5 | **Inspector** | `ClipPanel` + `EmptyFramePanel` | Keep as contextual panel |
| 6 | **Layouts** | `FramingLayoutBar` (Solo/Split/PiP/Trio/Centered) | Keep |
| 7 | **Export** | `ExportModal` + `useExportPipeline` | Keep |

### Explicit Exclusions (DELETE)

| Feature | Files/Components | Lines | Verification |
|---------|------------------|-------|--------------|
| **Captions** | `InspectorTabs.tsx` (CaptionsPanel), `ContextualToolRail.tsx` (captions tool), `VideoEditor.tsx` (caption state/handlers) | ~150 lines | No references in recording studio |
| **Stickers** | `InspectorTabs.tsx` (StickerPanel), `ContextualToolRail.tsx` (stickers tool), `VideoEditor.tsx` (sticker state/handlers) | ~100 lines | No references in recording studio |
| **Text Overlays** | `InspectorTabs.tsx` (TextPanel), `ContextualToolRail.tsx` (text tool), `VideoEditor.tsx` (overlay state/handlers) | ~200 lines | No references in recording studio |
| **Templates** | `InspectorTabs.tsx` (TemplatesPanel), `ContextualToolRail.tsx` (templates tool), `VideoEditor.tsx` (premiumVisual) | ~50 lines | No references in recording studio |
| **Background** | `InspectorTabs.tsx` (BackgroundPanel), `ContextualToolRail.tsx` (background tool), `VideoEditor.tsx` (background state/handlers) | ~80 lines | Recording uses `settings.teleprompter` only |
| **Advanced Audio** | `InspectorTabs.tsx` (Audio tab), `VideoEditor.tsx` (audio track UI, volume per clip) | ~100 lines | Keep basic clip volume in ClipPanel only |
| **Overlay Layers** | `VideoEditor.tsx` (addOverlayLayer, overlay track), `InspectorTabs.tsx` (media tab overlay button) | ~60 lines | Recording uses screen-camera composition only |
| **SRT Import/Export** | `VideoEditor.tsx` (importSrt), `InspectorTabs.tsx` (exportSrt) | ~40 lines | No references in recording studio |

**Total deletion: ~780 lines across 3 files**

---

## 2. Shared Infrastructure to Preserve (Zero Changes)

| Module | Purpose | Used By |
|--------|---------|---------|
| `project-compositions.ts` | Timeline types, framing layouts (solo/split/pip/trio/centered/clip16x9), normalization | Both |
| `timeline-ops.ts` | Pure timeline mutations (addTrack, appendClipToTrack, applyFramingLayout, etc.) | Editor |
| `framing.ts` | Source crop/zoom/pan math | Editor |
| `local-projects-store.ts` | IndexedDB project persistence (guest + cloud drafts) | Both |
| `recording/recovery.ts` | Session recovery (chunk-store, 24h TTL, sweep policy) | Recording |
| `useExportPipeline` / `renderCompositionToMp4` / `export-config.ts` | Export pipeline (artifact verification, upload, download) | Editor |
| `media-backup.ts` | Cloud backup for device projects | Both |
| `entitlements.ts` | Plan gating (Free: 16:9 only, Creator: all platforms) | Both |

---

## 3. Unification Plan

### 3.1 Single Shell (Already 90% There)

Both routes use `AppShell`:
- `/studio/record` → `StudioPage` → `StudioWorkspace` → `AppShellFrame`
- `/studio/editor/[projectId]` → `VideoEditor` wrapped in `AppShell` with `hideTopBar=true`

**Action:** Remove `hideTopBar` from editor; use `workspaceHeader` for contextual title/breadcrumbs/save status (already implemented in `EditorWorkspaceHeader`). Unify topbar center slot with `WorkspaceModeSwitcher`.

### 3.2 Unified Inspector Panel System

**Current:**
- Recording: `InspectorPanel` (phase-aware: preparing/recording/review, drawer on mobile, docked on desktop)
- Editor: `InspectorTabs` (8 tabs, tab strip, floating panel on mobile, docked rail on desktop)

**Target:** Single `WorkspaceInspector` component:
- Desktop (≥1280px): Collapsible right rail (width persisted, minimizable to edge)
- Tablet (640-1279px): Slide-in drawer from right
- Mobile (<640px): Bottom sheet (72dvh max, swipe to dismiss)
- Tab navigation: `ContextualToolRail` (desktop vertical, mobile horizontal in sheet header)
- Panel content: Swapped by active tool — no built-in tab strip when rail present
- Phase-aware sections (recording: script/teleprompter/camera; editor: media/clip/layouts/export)

**Files to create:** `src/components/shell/WorkspaceInspector.tsx`
**Files to delete:** `InspectorPanel.tsx`, `InspectorTabs.tsx`, `ContextualToolRail.tsx`

### 3.3 Unified TransportBar

**Current:**
- Recording: `TransportBar` (lines 2098-2175 in `page.tsx`) — record/pause/resume/stop, capture source, mic/cam toggles, device chips
- Editor: `TransportBar` (`src/components/editor/TransportBar.tsx`) — play/pause, seek, timeline ruler

**Target:** Single `TransportBar` with mode prop:
- `mode="record"`: Capture controls (source, start/pause/stop, mic/cam, devices)
- `mode="edit"`: Playback controls (play/pause, seek, timeline ruler, loop)
- Shared: Time display, keyboard shortcuts (Space = record/play, P = pause)

**Files to modify:** Create unified `src/components/shell/TransportBar.tsx`, update both pages

### 3.4 Mobile Recording Setup Discoverability

**Problem:** On mobile, recording setup (camera/mic permissions, teleprompter, format picker) is hidden behind inspector drawer or canvas overlays.

**Solution:** Bottom sheet on mobile (`<640px`) that opens automatically on first visit:
- Camera/mic permission request (prominent)
- Format picker (16:9 only for Free, all for Creator)
- Teleprompter toggle + script editor
- "Start Recording" primary CTA
- Dismisses once recording starts; accessible via inspector toggle afterward

**Files to modify:** `src/app/studio/record/page.tsx`, `InspectorPanel.tsx` → new `RecordingSetupSheet.tsx`

### 3.5 Formalized Recording Session Lifecycle

**Current states (implicit):** `idle` | `countdown` | `recording` | `paused` | `completed` | `review`

**Required explicit states:**
```
Setup → Ready → Recording → Finalizing → Completed
                ↓
            Interrupted → Recoverable (chunks in store, TTL 24h)
                ↓
            Recovery unavailable (TTL expired / no chunks)
                ↓
            Discarded (user deleted / New Video)
```

**Implementation:** Add `sessionPhase` state machine in `useRecorder` / `useMasterRecording`, expose via `recording-store` for UI. Status lines (`RecordingStatusLine`, `ReviewStatusLine`) already show backup state — extend with phase labels.

### 3.6 Autosave / Draft Lifecycle

**Current issues:**
- Editor opens with empty timeline if no composition saved
- Autosave debounced but no confirmed persistence UI
- No navigation protection (unsaved changes lost on route change)

**Required behavior:**
1. **No empty project on open:** Load existing composition OR create default timeline with media auto-populated
2. **Draft only on meaningful work:** `dirty` flag set only after user interaction (not on load)
3. **Debounced saves with confirmed persistence:** 2s base delay, exponential backoff on failure (2s → 4s → 8s → max 60s), "Saved" toast only after transaction commits
4. **Navigation protection:** `beforeunload` + router guard showing Save/Discard/Stay dialog
5. **Draft persistence:** Device projects save to IndexedDB immediately; cloud projects save composition + project name

**Files to modify:** `VideoEditor.tsx` (autosave effect, navigation guard), `local-projects-store.ts` (already transactional)

---

## 4. Implementation Order

### Phase 1: Prune Editor (Safe Deletions)
1. Delete `CaptionsPanel`, `StickerPanel`, `TextPanel`, `TemplatesPanel`, `BackgroundPanel` from `InspectorTabs.tsx`
2. Remove `captions`, `stickers`, `text`, `templates`, `background` from `INSPECTOR_TABS` and `EditorTool` type
3. Remove corresponding tools from `ContextualToolRail.tsx`
4. Remove caption/text/sticker state and handlers from `VideoEditor.tsx` (~200 lines)
5. Remove `audio` tool from rail (keep clip volume in ClipPanel)
6. Remove overlay layer logic (`addOverlayLayer`, overlay track) from `VideoEditor.tsx`
7. Run typecheck/lint/tests

### Phase 2: Unified Inspector
1. Create `WorkspaceInspector.tsx` combining:
   - `InspectorPanel` responsive behavior (drawer/sheet/rail)
   - `InspectorTabs` panel content (MediaTab → MediaPanel, ClipPanel, EmptyFramePanel, LayoutsPanel, ExportPanel)
   - `ContextualToolRail` as tab navigation
2. Update `VideoEditor.tsx` to use `WorkspaceInspector`
3. Update `studio/record/page.tsx` to use `WorkspaceInspector` (replace `InspectorPanel`)
4. Run typecheck/lint/tests

### Phase 3: Unified TransportBar
1. Create `src/components/shell/TransportBar.tsx` with mode prop
2. Update `studio/record/page.tsx` to use unified bar
3. Update `VideoEditor.tsx` to use unified bar
4. Run typecheck/lint/tests

### Phase 4: Shell Unification
1. Remove `hideTopBar` from editor page
2. Ensure `EditorWorkspaceHeader` publishes complete `workspaceHeader` config
3. Verify `WorkspaceModeSwitcher` works in both modes
4. Run typecheck/lint/tests

### Phase 5: Mobile Recording Setup
1. Create `RecordingSetupSheet.tsx` (bottom sheet, auto-open on mobile first visit)
2. Integrate into `studio/record/page.tsx`
3. Run typecheck/lint/tests

### Phase 6: Recording Lifecycle & Autosave Hardening
1. Add `sessionPhase` state machine to recording hooks
2. Strengthen autosave in `VideoEditor.tsx` (navigation guard, confirmed persistence)
3. Run typecheck/lint/tests

### Phase 7: Verification
- `npm run env:check`
- `npx tsc --noEmit`
- `npm run lint`
- `npm test`
- `npm run test:mp4`
- `npm run test:e2e`
- `npm run build`
- `git diff --check`

---

## 5. Risk Assessment

| Change | Risk | Mitigation |
|--------|------|------------|
| Delete 5 inspector panels | Low — no recording dependencies, no tests for these panels | Verify no imports in recording code; run test suite |
| Unified Inspector | Medium — touches both recording and editor | Develop behind feature flag; test both modes independently |
| Unified TransportBar | Medium — different control sets | Mode prop keeps logic separate; shared component only for chrome |
| Mobile Setup Sheet | Low — additive only | Progressive enhancement; desktop unchanged |
| Recording Lifecycle | Low — internal state machine | Existing status lines already consume backup state |
| Autosave Hardening | Medium — navigation guard affects UX | Test thoroughly; follow existing `ConfirmDialog` pattern |

---

## 6. File Impact Summary

### Delete
- `src/components/editor/InspectorTabs.tsx` (727 lines) → replaced by `WorkspaceInspector`
- `src/components/editor/ContextualToolRail.tsx` (89 lines) → replaced by `WorkspaceInspector` rail
- `src/components/layout/InspectorPanel.tsx` (788 lines) → replaced by `WorkspaceInspector`

### Create
- `src/components/shell/WorkspaceInspector.tsx` (~500 lines)
- `src/components/shell/TransportBar.tsx` (~200 lines)
- `src/components/studio/RecordingSetupSheet.tsx` (~150 lines)

### Modify
- `src/app/studio/record/page.tsx` (2,800 lines) — use unified inspector, transport, setup sheet
- `src/app/studio/editor/[projectId]/page.tsx` — remove `hideTopBar`, use unified inspector, transport
- `src/components/editor/VideoEditor.tsx` (2,245 lines) — remove out-of-scope features, use unified inspector
- `src/components/editor/EditorWorkspaceHeader.tsx` — ensure complete workspaceHeader config
- `src/components/shell/AppShell.tsx` — verify no `hideTopBar` needed

### Preserve (No Changes)
- `src/lib/project-compositions.ts`
- `src/lib/editor/timeline-ops.ts`
- `src/lib/editor/framing.ts`
- `src/lib/local-projects-store.ts`
- `src/lib/recording/recovery.ts`
- `src/lib/recording/chunk-store.ts`
- `src/hooks/useExportPipeline.ts`
- `src/lib/composition-renderer.ts`
- `src/lib/export/export-config.ts`
- `src/lib/media-backup.ts`
- `src/lib/entitlements.ts`