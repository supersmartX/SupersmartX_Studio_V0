# SupersmartX Studio documentation

This directory is organised by how the documentation is used:

- `core/` — product (PRD), architecture, information architecture, components,
  design system, flows, the product changelog and change control.
- `engineering/` — API contracts, database, storage, export pipeline, entitlements
  and testing contracts, plus data ownership.
- `security/` — authentication, authorization and the security posture.
- `billing/` — Paddle integration, payment remediation and migration rehearsal.
- `operations/` — deployment, local development, environment, incident response,
  rollback, troubleshooting and the production runbook.
- `archive/` — historical audits, phase-validation evidence and completed reports.
  **Archive documents are point-in-time and are never updated.**

## Start here

| If you need… | Read |
| ------------ | ---- |
| What the product is and who it is for | `core/PRD.md` |
| How the system is put together | `core/ARCHITECTURE.md` |
| Which endpoint does what | `engineering/API-CONTRACTS.md` |
| What a plan is allowed to do | `engineering/ENTITLEMENTS.md` |
| The database and migrations | `engineering/DATABASE.md` |
| The upload/export path | `engineering/EXPORT_PIPELINE.md`, `engineering/STORAGE.md` |
| How to test and what must pass | `engineering/TEST_PLAN.md` |
| How to run and operate it | `operations/LOCAL_DEVELOPMENT.md`, `operations/PRODUCTION-RUNBOOK.md` |
| How a change must be approved | `core/CHANGE-CONTROL.md` |

## Maintenance rule

Documentation describes the code as it is, not as it was planned. When the code
and a document disagree, the code wins — update the document in the same change
that alters the behavior. Files under `archive/` are the exception: they are
history and stay frozen.
