# SupersmartX Studio — App Shell & Adaptive Workspace Design

## 1. UX Strategy

### Product character
SupersmartX Studio should feel like a **calm creative instrument**, not an admin dashboard. The shell exists to orient the user and get out of the way. The workspace content — recording canvas, the single-canvas editor, project asset, export flow — is always the primary object.

### Design principles
- **Workspace first.** Navigation and chrome are quiet. The active creation surface gets the most space, contrast, and attention.
- **One shell, many modules.** Record, Create, Projects, Library, Exports, and Settings share the same frame, navigation language, and command system. New modules plug in without changing how the app is learned.
- **Progressive disclosure.** Common actions are visible; advanced controls live in contextual panels, command bar results, or inspector drawers.
- **Calm density.** Information is structured and scannable, but never crowded. Empty areas are intentional.
- **Honest state.** A workspace appears in navigation only once it has a real destination; nothing is shown as coming-soon outside this design doc.
- **Preserve capture flow.** The existing recording studio remains the first real workspace. Shell changes must not interfere with camera, teleprompter, recording, or export behavior.

### Experience model
- **Home** is a launch surface, not analytics. It answers: what can I do now, and where do I continue?
- **Record** is the live production workspace. It keeps the existing capture-first layout: canvas, transport, contextual inspector.
- **Delivered workspaces** (Editor, Projects, Library, Exports) use the same shell with different workspace layouts: canvas, browser, or utility.
- **Command bar** is the fast path for navigation and actions. It reduces the need to add more visible chrome as modules grow.

## 2. Information Architecture

### Primary destinations
| Destination | Route | Status | Purpose | Workspace type |
|---|---|---|---|---|
| Home | `/home` | Live | Calm start surface, quick actions, workspace overview | Launch |
| Record | `/studio` | Live | Teleprompter/camera/screen recording studio | Canvas |
| Editor | `/studio/editor`, `/studio/editor/[projectId]` | Live | Single-canvas editor: text, captions, stickers, background, audio. There is no timeline | Canvas |
| Projects | `/projects`, `/projects/[id]` | Live | Project browser and ongoing work | Browser |
| Library | `/library` | Live (Creator cloud; local for Free) | Media assets, recordings, reusable clips | Browser |
| Exports | `/exports` | Live | Render/delivery status and export history | Utility/browser |
| Settings | `/settings` | Live | Account, plan, workspace preferences | Utility |

### Secondary/support destinations
| Destination | Route | Status | Notes |
|---|---|---|---|
| Billing history | `/billing` | Live | Reachable from settings; uses shell |
| Landing page | `/` | Live | Marketing page, outside app shell |
| Pay/contact/legal | `/pay`, `/contact`, `/legal/privacy`, `/legal/terms`, `/legal/refund` | Live | Outside app shell |

### Navigation rules
- Primary nav contains only top-level workspace destinations. No feature-level clutter.
- Record remains a first-class destination because it is the current core product.
- Studio-local panels (teleprompter inspector, local recordings library toggle) stay inside the Record workspace; they are not promoted to global nav.
- New modules get a route and a working workspace before they appear in navigation, so navigation never advertises something that does not exist.

## 3. App Shell Layout

### Desktop layout
```
┌──────────────────────────────────────────────────────────────────────────────┐
│ AppRail │ AppTopBar: [Mobile] [Title/Context] [Command] [Workspace Actions] │
│  64px   ├──────────────────────────────────────────────────────────────────┤
│ icons   │ Workspace Content                                                │
│         │ ┌───────────────────────────────────────────────┬──────────────┐ │
│ Home    │ │ Primary workspace                             │ Contextual   │ │
│ Record  │ │ (canvas/browser/utility)                      │ panel        │ │
│ Editor  │ │                                               │ (optional)   │ │
│ Projects│ │                                               │              │ │
│ Library │ │                                               │              │ │
│ Exports │ └───────────────────────────────────────────────┴──────────────┘ │
│         │ [Workspace bottom bar / transport when needed]                   │
│ Settings│                                                                  │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Shell regions
- **AppRail** — persistent left navigation. Default 64px icon rail; expandable to 232px with labels. Brand mark at top, primary destinations in middle, settings and collapse control at bottom.
- **AppTopBar** — 56px, quiet. Mobile nav trigger, workspace title, command bar trigger, workspace actions/user slot.
- **Workspace Content** — fills remaining height. No global card grid. Pages choose their own internal layout.
- **Contextual Panel** — optional right-side inspector/panel. Used by Record today; future editors can reuse the same pattern.
- **Command Bar** — global overlay (`Cmd/Ctrl+K`). Navigation + actions.

### Responsive behavior
- **Desktop (`md+`)**: rail visible, top bar shows command trigger text, workspace uses full remaining width.
- **Mobile/tablet (`<md`)**: rail becomes a drawer from the left; top bar keeps menu button, title, compact command button, and essential actions.
- **Compact studio (`<xl`)**: existing studio inspector remains drawer behavior. The shell does not force a docked panel.

### Layout rules
- Shell uses `100dvh` and `overflow-hidden`; workspaces manage their own scroll.
- Content area is `flex-col min-h-0`. Canvas workspaces keep center stage; browser/utility pages use internal scroll containers.
- Avoid persistent thick borders and heavy shadows. Use subtle borders (`white/[0.04-0.08]`), low-contrast surfaces, and accent only for active/focus/primary actions.

## 4. Component System

### Shell components
| Component | Responsibility | Notes |
|---|---|---|
| `AppShell` | Provides `ShellProvider`, rail, top bar, command bar, content frame | Used by simple pages/layouts |
| `AppShellFrame` | Shell frame without provider | Used when provider is mounted higher (studio) |
| `AppRail` | Primary/secondary navigation, collapse, mobile drawer | Single nav config source |
| `AppTopBar` | Context title, command trigger, action/right slot | Workspace can inject right-side actions |
| `CommandBar` | Cmd/Ctrl+K quick navigation/actions | Extensible action registry later |
| `ShellContext` | Command bar state, mobile nav, top bar slots/title | Minimal workspace-to-shell bridge |
| `PlaceholderWorkspace` | Honest future-module destination | Reusable for planned modules |

### Workspace primitives (foundation)
| Primitive | Use |
|---|---|
| `WorkspaceHeader` pattern | Title, context, primary actions; provided by `AppTopBar` + context |
| `WorkspaceCanvas` | Existing studio canvas/transport area; future editor timeline/canvas |
| `WorkspacePanel` | Existing inspector pattern; right-side contextual controls |
| `WorkspaceBrowser` | Future projects/library/exports list/grid layouts |
| `WorkspaceEmptyState` | Calm “nothing here yet / start here” state |

### Design tokens (existing + shell)
- **Background/canvas**: `--color-canvas` / `#09090B` remains the base.
- **Surface**: `--color-surface`, `--color-elevated` for cards, drawers, command bar.
- **Text**: primary/secondary/muted tokens; avoid pure white body text.
- **Accent**: existing purple `--color-accent` for active nav, primary actions, focus, command selection.
- **Radius**: 12px for controls, 16-20px for panels/cards/command bar.
- **Spacing**: 4px base; shell uses 8/12/16/24/32 rhythm.
- **Motion**: 150-200ms ease-out for rail collapse, drawer, command bar, hover. No decorative motion.

### Visual rules
- Default to dark, low-noise surfaces. No heavy gradients behind work content.
- Active nav item: subtle accent tint + small left indicator bar + accent icon.
- Primary action: one per workspace context. Secondary actions are quiet ghost/outline buttons.
- Cards are only for browse/launch contexts; never wrap the main canvas in unnecessary cards.

## 5. Top Bar & Command Bar

### Top bar
The top bar is a **workspace control strip**, not a marketing header.

**Left:** mobile menu (mobile only) + workspace title/context.
**Center/right:** command bar trigger (`Search or jump to...`, `⌘K`).
**Right:** workspace-specific actions and user/account controls.

### Studio top bar actions
The Record workspace injects its existing actions into the shell top bar:
- Local recordings library toggle (studio-local panel)
- Share / Download / Copy link / Export
- Teleprompter/inspector toggle
- User menu / sign in / plan

This preserves studio functionality while removing the old standalone header.

### Command bar
**Purpose:** fast navigation, action discovery, future extensibility.

**Initial command groups:**
- **Actions**: New recording, Account settings.
- **Navigate**: Home, Record, Create, Projects, Library, Exports, Settings.

**Behavior:**
- `Cmd/Ctrl+K` toggles globally.
- Arrow keys move selection, Enter runs, Esc closes.
- Query filters by label, description, keywords.
- Results show destination/status (`Soon` for placeholders).
- Future: register workspace-specific commands (New project, Open export, Insert caption, Toggle teleprompter).

**Why command bar matters:** as modules grow, the rail stays small and stable while power actions remain discoverable.

## 6. Navigation Model

### Primary nav
- Home
- Record
- Create
- Projects
- Library
- Exports
- Settings (secondary section)

### Interaction model
- **Rail**: always visible on desktop; icon-first, expandable labels. Tooltips in collapsed mode.
- **Mobile drawer**: same nav model, full labels, closes on navigation/outside click/Escape.
- **Active state**: route-based. Record is active for `/studio/*`.
- **Placeholder state**: visible, clickable, honest. “Soon” badge and a useful placeholder page.
- **Command bar**: parallel navigation path; never the only path.

### Extensibility rules
- Adding a module requires: nav config entry, route, icon, placeholder/workspace page, command bar entry.
- No module should require a new shell layout or a second nav paradigm.
- Workspace-local sub-navigation (e.g., studio script/library, future editor tabs) lives inside the workspace, not in the global rail.

## 7. Workspace Patterns

### Record workspace (existing, preserved)
- **Layout:** canvas center + transport bottom + contextual inspector right.
- **Shell integration:** AppShell rail/top bar/command bar; studio injects actions via top bar slot.
- **Local library:** studio keeps a local recordings toggle in the top bar because local takes are capture-workspace state, not yet the global Media Library.
- **Rule:** do not redesign capture controls in this pass; only fit them into the shell.

### Create workspace (future)
- **Layout:** launch/canvas hybrid. Start-new cards, recent templates, then canvas/editor.
- **Modules:** project creation, template picker, AI/script/caption generation entry points.
- **Pattern:** same shell; content uses large start cards and a recent-work list, not dashboard widgets.

### Projects workspace (future)
- **Layout:** browser. Filters/search on top, project grid/list in content, optional details panel.
- **Pattern:** calm metadata, strong thumbnails/previews, quick open actions.

### Library workspace (future)
- **Layout:** browser with asset filters (recordings, uploads, audio, images, generated).
- **Pattern:** media-first grid/list, preview drawer, bulk actions in contextual bar.

### Exports workspace (future)
- **Layout:** utility/browser. Export queue/history, status, download/retry actions.
- **Pattern:** clear status chips, no dense analytics; focus on delivery and recovery.

### Settings workspace (live)
- **Layout:** utility page inside shell. Narrow content column, clear sections.
- **Pattern:** account/plan/billing/support; no dashboard cards overload.

## 8. Module Integration Pattern

### Adding a new module
1. **Register nav item** in `src/components/shell/nav.ts` with id, label, href, icon, description, section, status.
2. **Add route** under `src/app/<module>/page.tsx`. Use `PlaceholderWorkspace` until real workspace exists.
3. **Add command bar entry** automatically via nav config; add module-specific actions when needed.
4. **Choose workspace pattern**: canvas, browser, utility, or hybrid. Reuse shell and panel primitives.
5. **Register workspace actions** through `ShellContext` (`setTopBarRight`, `setTopBarActions`, `setWorkspaceTitle`).
6. **Keep local state local**. Studio capture state stays in studio; project/editor state should live in its module.

### Guardrails
- No module may introduce a second global left nav.
- No module may change rail ordering without IA review.
- Placeholder routes must be honest and navigable.
- New modules should default to the shell’s scroll/content rules before inventing custom page chrome.

## 9. Migration Plan

### Phase 1 — Foundation (implemented now)
- Add shell nav config, `AppShell`, `AppRail`, `AppTopBar`, `CommandBar`, `ShellContext`.
- Add route skeletons for Home, Create, Projects, Library, Exports.
- Wrap Settings and Billing in the shell.
- Integrate Record (`/studio`) into the shell while preserving recording/export behavior.
- Keep landing page outside the app shell.

### Phase 2 — Workspace refinement
- Add workspace-aware breadcrumbs/title context.
- Add command registry so modules can register actions.
- Move studio-local library into a richer media/library model when data model exists.
- Add recent work / continue cards on Home using real project/recording data.

### Phase 3 — Module rollout
- **Create**: project creation flow, templates, script/import entry.
- **Projects**: project index, project detail, asset grouping.
- **Library**: unified media browser, asset preview, upload/import.
- **Exports**: export history, queue, retry/download/status.

### Phase 4 — Polish
- Persist command history and recent destinations.
- Add workspace-specific keyboard shortcut maps.
- Add cross-module search (projects, recordings, exports).
- Refine light/density modes only if product needs them; default remains calm dark.

## 10. Founder-Fit Rationale

This direction fits SupersmartX because it preserves the product’s current strength — **a focused, browser-native recording studio** — while preparing for the real roadmap: projects, editing, captions, templates, exports, and media management.

The old structure was studio-centric: useful now, but it would force every new capability into ad-hoc panels or separate pages. The new shell gives the product a stable frame: a compact rail for orientation, a quiet top bar for context, a command bar for speed, and workspace slots for canvas/panel/browser layouts. 

The result is intentionally calm. It avoids SaaS dashboard clutter, avoids a heavy “AI app” aesthetic, and keeps the creative surface dominant. Most importantly, it makes the next modules additive: they can plug into the same navigation, command system, and layout patterns instead of triggering another redesign.
