# Components

The component inventory is organised by workspace. Every component lives under
`src/components/`; primitives under `src/components/ui/` are the only ones a
feature should compose from directly.

## Primitives — `src/components/ui/`

| Component | Purpose |
| --------- | ------- |
| `Button` | The single action atom (variants + sizes). |
| `IconButton` | Icon-only action with a required accessible label. |
| `Card` | Surface container with the shared radius/border. |
| `Modal` | Focus-trapped dialog shell used by every dialog below. |
| `ConfirmDialog` | Destructive-action confirmation. |
| `EmptyState` | Shared empty/loading placeholder. |
| `Progress` | Determinate/indeterminate progress bar. |
| `SegmentedControl` | Pill switcher. A segment may be `disabled` (inert) or `gated` (announced unavailable but still clickable, so the caller can route to an upgrade path). |
| `RadioChipGroup` / `ViewToggle` | Mutually exclusive choice controls. |
| `Select` / `Slider` / `Toggle` | Form controls bound to the design tokens. |
| `Tooltip` | Pointer/focus hint. |

## Studio — `src/components/studio/`

Recording surface: `CameraPreview`, `CameraOffOverlay`, `InitOverlay`,
`CountdownOverlay`, `RecordingBadge`, `Timer`, `DailyRecordingIndicator`,
`FocalGuideway`, `TeleprompterOverlay`, `TeleprompterCountdown`, `WebcamToolbar`,
`ScreenWebcamPreview`, `RecordingFormatPicker` (Three core ratios only),
`PlatformPreviewSwitcher` (the authoritative platform choice; a locked format is
`gated`, so the click reaches the upgrade prompt instead of being swallowed),
`ReviewPlayer`, `ReviewStatusLine`, `RecordingStatusLine`, `LibraryPanel`,
`ProjectPickerModal`, `StudioLanding`, `ShortcutsDialog`.

## Editor — `src/components/editor/`

`VideoEditor` (composition root), `PreviewCompositor`, `CanvasAddMenu`,
`ContextualToolRail`, `EditorToolbar`, `EditorWorkspaceHeader`, `EmptyFramePanel`,
`FramingLayoutBar`, `InspectorTabs`, `InspirationLoader`, `QuickActions`,
`SelectionFloatingToolbar`, `TransportBar`.

## Shell — `src/components/shell/`

`AppShell`, `AppRail`, `AppTopBar`, `MobileTabBar`, `CommandBar`,
`ShellContext`, `WorkspaceModeSwitcher` (passes `disabled`, never `gated` — an
unavailable workspace switch is genuinely inert).

`MobileTabBar` is the below-`md` navigation: Home, Studio, Projects, Library and
a `More` button that opens the same drawer the top-bar trigger opens (one
navigation tree, two entry points). It is a flex sibling of `<main>`, not a
fixed overlay, so no page needs compensating bottom padding, and it is not
rendered at all in focused workspaces (`AppShell hideTopBar`) — the editor's
breadcrumb is the way back out. Its `<nav>` is named "Mobile tab bar"; the
drawer's remains the only "Primary".

## Dialogs — `src/components/dialogs/`

`ExportModal`, `PricingModal`, `UpgradePromptModal`, `WelcomeModal`,
`PostDownloadEngagement`. All dialogs use `useModalAnimation` (swipe-to-close).

## Other groups

- `auth/` — `AuthModal`, `AuthProvider`, `SignInPrompt`, `SocialButton`,
  `BrandLogo`, `InputGroup`, `StepItem`, `AuthIcons`.
- `billing/` — `PaddleCheckout` (opens an existing transaction only),
  `BillingWorkspaceHeader`.
- `library/`, `projects/`, `exports/`, `home/`, `settings/` — one header
  component per workspace plus their list/card rows.
- `settings/` — one card per preference group (`AppearanceCard`,
  `RecordingPreferencesCard`, `EditorPreferencesCard`, `ExportPreferencesCard`,
  `InteractionPreferencesCard`, `BackupPreferencesCard`, `PrivacyCard`,
  `UsageCard`, `SecuritySection`).
- `seo/` — `JsonLd` (structured data with the CSP nonce), `CspNonce`.
- `pwa/` — `ServiceWorkerRegistrar` (registers `public/sw.js` in production,
  unregisters it in development).

## Conventions

- Compose from primitives; never re-implement a button, modal or toggle.
- Every interactive element has an accessible name; state changes are
  announced (`aria-pressed`, `aria-disabled`, `aria-live`, `role=alert`).
- Cleanup is mandatory: object URLs revoked, tracks stopped, intervals and
  listeners cleared (`AGENTS.md` §8).
