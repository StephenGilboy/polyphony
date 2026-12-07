---
id: FER-0002
context: Access
epic: FER
title: Fermata storage - Subjects, last-used and the Audit log in D1
type: security
wave: 8
branch: story/FER-0002-fermata-storage
model_tier: top
paths:
  - edge/workers/fermata/migrations/**
  - edge/workers/fermata/src/domain/audit/**
  - edge/workers/fermata/src/domain/subject/**
  - edge/workers/fermata/src/shell/storage/**
  - edge/workers/fermata/test/storage/**
  - edge/workers/fermata/wrangler.jsonc
  - infra/roots/staging/main.tf
  - infra/roots/production/main.tf
depends_on: [FER-0001, INFRA-0005]
decisions: [D-09, D-11, D-26, D-27, D-30, D-32, D-34, D-35, D-39, D-46, D-47, D-06]
blocked_by_oq: []
acceptance:
  - "Given a Visitor signs in for the first time, when their Subject is recorded, then one row holds their SubjectId and email, and signing in again reuses it"
  - "Given a Grant's tokens were accepted, when last-used is recorded for it, then the Grant's last-used time is updated and no other Grant's is"
  - "Given a Grant is granted, refreshed, revoked or expires, when Fermata records it, then an Audit log entry holds the event, the SubjectId, the client, the Scopes and the time"
  - "Given the Owner grant events of D-34, when they are recorded, then they use the same Audit log with their own event names"
  - "Given an Audit log, when the Owner's view or the connection page reads it, then entries come back newest first and filterable by Subject and Grant"
  - "Grant state is never stored in these tables; whether a Grant is live is always read from the OAuth library's store (D-26)"
  - "Fermata's D1 database is declared in OpenTofu as polyphony-fermata-staging and polyphony-fermata-production, migrations apply idempotently, and production's is created empty (D-47)"
security:
  - "Given an email, client name or Scope string holding SQL, quotes or control characters, when it is stored, then it is bound as a parameter and read back unchanged"
  - "Given the Audit log, when anything tries to update or delete an entry outside the retention job, then storage refuses it"
  - "Given any Audit log entry or log line, when it is written, then it holds the SubjectId and never the email"
  - "Given another Worker's wrangler config, when the gate checks it, then no Worker but Fermata binds Fermata's D1 database"
  - "Given a last-used write for a Grant id that does not exist, when it arrives, then nothing is created"
tasks:
  - migrations for subjects, last_used and audit_log, with an append-only trigger on audit_log
  - domain types for Subject and AuditEntry as immutable values; event names from the Glossary
  - shell repository functions over D1 with prepared statements only; tests against local D1
  - D1 declared through infra/modules/storage in the staging and production roots
---

## Intent
Fermata keeps the few facts the OAuth library doesn't: who each Subject is, when each Grant was last used, and an append-only record of what happened to every Grant, so the Owner and each Visitor can see their access and abuse can be spotted (D-09, D-26).

## Notes
- Grants and tokens stay in the OAuth library's store (D-26); these tables never duplicate whether a Grant is live.
- Sign-in link records are FER-0003's table and Pending owner grants FER-0007's; retention and Forget me are FER-0010.
- Cadence reports last-used (D-09, CAD-0004) through FER-0004's RPC entrypoint, which calls this story's store.
- Depends on INFRA-0005 only to order the edits to `infra/roots/*`.

## Out of scope
The OAuth wiring (FER-0004), retention (FER-0010) and any page that shows this data (FER-0005).
