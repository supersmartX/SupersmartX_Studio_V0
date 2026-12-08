# Information architecture

## Top-level routes

| Route | Audience | Purpose |
| ----- | -------- | ------- |
| `/` | public | Marketing: hero, workflow comparison, pricing, FAQ, structured data. |
| `/home` | signed in | Workspace entry / recent activity. |
| `/studio` | signed in / guest preview | Record: teleprompter → camera → review → export. |
| `/studio/record` | signed in | Alias entry for the recording surface. |
| `/studio/editor`, `/studio/editor/[projectId]` | signed in | Canvas editor (text, captions, stickers, background, audio). |
| `/projects`, `/projects/[id]` | signed in | Projects and their compositions. |
| `/library` | Creator | Cloud media assets (local store for Free). |
| `/exports` | signed in | Export history and in-progress jobs. |
| `/settings` | signed in | Preferences, privacy, security, usage, backup. |
| `/billing` | signed in | Subscription status, plan change, cancellation. |
| `/pay` | signed in | Merchant payment page; opens the existing transaction only. |
| `/auth/signin`, `/auth/reset-password` | public | Authentication and reset. |
| `/contact`, `/support/success` | public | Support and post-support confirmation. |
| `/legal/{privacy,terms,refund}` | public | Legal. |

## App shell

- **Rail** (`AppRail`) — primary workspace navigation at `md` and up.
- **Tab bar** (`MobileTabBar`) — the same destinations below `md`: Home, Studio,
  Projects, Library, and `More` (opens the drawer, where Exports, Settings,
  Billing and support live). One navigation tree, two entry points; the tab bar
  is not rendered in focused workspaces, where the workspace breadcrumb exits.
- **Top bar** (`AppTopBar`) — workspace title, account menu (subscription
  status + sign out), theme toggle.
- **Command bar** (`CommandBar`) — keyboard-driven actions.
- **Workspace mode switcher** — Record ↔ Editor; a locked mode is `disabled`
  (genuinely inert) rather than routed to an upgrade prompt.

## Billing navigation (three levels maximum)

Account menu → pricing → payment page. Pricing presents a signed quote; the
payment page resumes the existing transaction and never creates another
purchase. Actions there: reopen checkout, return to Studio. The account menu
owns subscription status and cancellation. Invoice and payment-method
navigation remain open work (`../billing/PAYMENT_REMEDIATION.md`).
