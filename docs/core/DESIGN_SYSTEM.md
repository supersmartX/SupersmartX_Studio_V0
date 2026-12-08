# Design system

Tokens are CSS custom properties defined in `src/app/globals.css` for both
themes (dark default, light override). Components consume them through the
Tailwind theme mapping — never hard-code a hex value in a component.

## Semantic tokens

| Token | Role |
| ----- | ---- |
| `canvas` | Page background |
| `surface` / `elevated` / `overlay` / `subtle` | Layered surfaces |
| `border-subtle` / `border-default` / `border-strong` / `border-faint` | Borders |
| `text-primary` / `text-secondary` / `text-muted` | Text hierarchy |
| `accent` / `accent-hover` / `accent-dark` / `accent-muted` / `accent-text` | The single brand accent (warm copper) |
| `ivory` / `ink` | Primary-button foreground/background pair |
| `input` / `hover` / `hover-strong` / `hover-strongest` / `ring-faint` | Interaction feedback |
| `shadow-glow` / `shadow-glow-recording` / `shadow-canvas` | Elevation and recording state |

## Rules

- No new palette, no fixed pixel colors. Add a token to `globals.css` in both
  themes when a genuinely new role appears.
- Reuse the existing spacing, radius and typography scales.
- State must be announced, not only coloured: `aria-live` for status text,
  `role="alert"` for errors, `aria-pressed`/`aria-disabled` for controls.
- Every workflow needs loading, success, error and offline states, and must
  be usable at mobile width.
- Marketing styles live in `src/styles/landing.css` and `src/styles/pricing.css`;
  everything else is Tailwind utilities over the tokens.

## Responsive and touch

- Breakpoints are Tailwind's defaults: `sm` 640, `md` 768, `lg` 1024. The
  navigation rail appears at `md`; below it the app uses the bottom tab bar.
- Lists that cannot survive a narrow viewport as tables render a stacked card
  list below `sm` and the table at `sm`+ (see `/exports`). Both trees stay in
  the DOM — `hidden` / `sm:hidden` keeps exactly one in the accessibility
  tree at any width — because the card carries the same data and actions.
- `src/app/globals.css` supplies `.touch-target` under `@media (pointer:
  coarse)`: a 44×44 CSS px floor applied per control. It is not global —
  dense editor toolbars must still fit a 360px row.
- Bottom-anchored chrome pads `env(safe-area-inset-bottom)`: the tab bar does,
  the editor's inspector sheet does, and `.studio-shell` subtracts the top and
  bottom insets from its height.
- Forms set `autoComplete`, `inputMode` and `enterKeyHint` on every text
  field (`InputGroup` exposes them for the auth modal). Without them mobile
  keyboards open without `@`, and password managers never offer to fill.
- The app header is a single 56px row from `sm` up and a two-row grid below
  it: identity (menu, back, title, save dot) on row one, then the workspace's
  own controls. A workspace that publishes `center` (the editor's mode
  switcher) owns row two; the shell moves its account cluster into that row
  and the workspace toolbar drops its labels. Right-align the identity block
  with `col-start-3`, never with `ml-auto` — auto margins fire in flex
  layout too and break the desktop row.
- `SegmentedControl` takes `compact` to hide labels below `sm` while keeping
  the accessible name: icons carry a phone header, words return at 640px.
- Grouped chips (the framing layout bar) wrap rather than scroll: a nowrap row
  wider than its panel clips its first and last chip at 360px.
- Z-order: content < floating editor chrome (30–40) < `.z-float` 50 <
  `.z-modal` 100 < `.z-drawer` 150 < `.z-onboard` 200 < `.z-toast` 300.
