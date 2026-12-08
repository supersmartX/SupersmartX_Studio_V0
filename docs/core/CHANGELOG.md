# Change log

Chronological record of shipped work. Each entry states what changed and what
verification backed it; unresolved work is listed, never implied to be done.

## 2026-12-05 — Project recordings and media-asset foundation

Project recordings, media assets and compositions have their own tables,
migrations and R2 key uniqueness (`project_recording_file_size_bigint`,
`media_asset_user_r2_key_unique`, `composition_rls`). Recording files are
`BigInt` byte counts (a 2 GiB export is one byte over `integer`).

## 2026-11-27 — Composition foundation

`project_compositions` persists the editor canvas. `remove_editor_motion_templates`
retired the motion-template rows.

## 2026-11-25 — Project foundation

`projects`, `project_recordings`, `project_export_refs` and the `/api/projects`
CRUD routes. `ProjectPickerModal` links a recording or export to a project.

## 2026-11-24 — Billing hardening and rate-limit buckets

`billing_operation` / `billing_adjustment` hardened the worker;
`rate_limit_buckets` added the distributed limiter used for login. Public tables
enable RLS.

## 2026-11-21 — Paddle confirmation email

Connected the existing Resend confirmation to verified Paddle transaction
completion, addressed to the customer email on the transaction and deduplicated
by transaction ID. Pending payments do not send a confirmation.

## 2026-11-20 — Payment remediation

Initial enrollment recovery, Paddle payment handoff, paid-only entitlement,
renewal attribution, serialized account updates, and active/failed-payment
customer guidance. Remaining release work: `../billing/PAYMENT_REMEDIATION.md`.

## 2026-11-18 — Paddle Billing migration

`billing_account`, `billing_reservation`, `billing_event`, `billing_transaction`
and the signed-quote → reservation → webhook → worker pipeline replaced the
prior order flow.
