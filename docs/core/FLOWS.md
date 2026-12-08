# Flows

Primary user journeys. Each flow is server-authoritative: the browser renders
what the API confirms, never what it hoped.

## 1. First visit → first export (anonymous/Free)

`/` (marketing) → `/studio` → script loaded → teleprompter with voice follow →
record → review → export dialog → platform chosen → local MP4 in the browser.

- Free is local/device-only by design (owner decision 2026-10-07): the export
  is encoded and downloaded locally, with a watermark at 720p.
- Cloud upload attempts are rejected with `403` before any quota check.

## 2. Sign up → paid activation

`/studio` → `AuthModal` (credentials or Google) → session → `PricingModal`
(signed quote from `/api/paddle/quote`) → durable `billing_reservations` row →
Paddle transaction → `/pay` (merchant checkout) → signed webhook →
`billing_events` inbox → leased worker → atomic entitlement grant.

- The browser callback never grants access. Only the verified webhook can.
- A retry that collides with an open order is answered `409` with that order's
  own price and the minutes left — never a bare refusal.
- Failure keeps the reservation identity and offers resume; it never blindly
  creates a second payable transaction.

## 3. Project edit → export

`/projects` → `/studio/editor/[projectId]` → composition (text, captions,
stickers, background, audio) → export at any launch ratio → results listed on
`/exports`.

## 4. Library and media assets

`/library` → bulk upload (presign → PUT/multipart → complete with HEAD
verification) → asset rows → attach to projects.

## 5. Account and security

`/settings` — preferences, privacy, security (password change),
`DELETE /api/user/delete` with typed confirmation.

## Abandonment and recovery

| Situation | Behaviour |
| --------- | --------- |
| Checkout abandoned | Reservation stays; the sheet reopens the *existing* session after explicit acceptance. |
| Browser refresh/close mid-export | IndexedDB blob and job row survive; re-export resumes. |
| Webhook missed | Daily worker cron reconciles against Paddle and projects the entitlement. |
| Auth expiry mid-flow | `401`; the client re-authenticates; the job row persists. |
