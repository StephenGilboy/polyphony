---
id: FER-0002
context: Access
epic: FER
title: Fermata storage - Subjects, last-used and the Audit log in D1
status: done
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
  - edge/workers/fermata/vitest.config.ts
  - edge/workers/fermata/test/node/bundle.test.ts
  - infra/roots/staging/terraform.tfvars
  - infra/roots/production/terraform.tfvars
  - infra/roots/staging/tests/fermata.tftest.hcl
  - infra/roots/production/tests/fermata.tftest.hcl
  - crates/counterpoint/tests/lifetime_behaviour.rs
  - GLOSSARY.md
  - requirements/decisions.md
  - development/backlog/followups.md
  - development/backlog/pr-notes/FER-0002.md
  - development/backlog/stories/FER-0002-fermata-storage.md
  - development/backlog/stories/FER-0003-sign-in.md
depends_on: [FER-0001, INFRA-0005]
decisions: [D-09, D-11, D-26, D-27, D-30, D-32, D-34, D-35, D-39, D-46, D-47, D-06, D-240, D-245]
blocked_by_oq: []
acceptance:
  - "Given a Visitor signs in for the first time, when their Subject is recorded, then one row holds their SubjectId and email, and signing in again reuses it"
  - "Given a Grant's tokens were accepted, when last-used is recorded for it, then the Grant's last-used time is updated, never moved earlier, and no other Grant's is"
  - "Given a Grant is made, when it is recorded, then its `granted` entry and its last-used row are written together or not at all"
  - "Given a Grant is granted, refreshed, revoked or expires, when Fermata records it, then an Audit log entry holds the event, the SubjectId, the client, the Scopes and the time"
  - "Given the Owner grant events of D-34, when they are recorded, then they use the same Audit log with their own event names"
  - "Given an Audit log, when the Owner's view or the connection page reads it, then entries come back newest first and filterable by Subject and Grant"
  - "Given a Sign-in link record, when it is consumed, then the caller gets its email and creation time once; a second consume gets the same answer as an unknown link"
  - "Grant state is never stored in these tables; whether a Grant is live is always read from the OAuth library's store (D-26)"
  - "Fermata's D1 database is declared in OpenTofu (the roots' `terraform.tfvars` storage map) as polyphony-fermata-staging and polyphony-fermata-production; the migrations create every table empty, and applying them again changes nothing (D-47)"
security:
  - "Given an email, client name or Scope string holding SQL, quotes or control characters, when it is stored, then it is bound as a parameter and read back unchanged"
  - "Given the Audit log, when anything updates an entry, replaces one by id, inserts one with a time not D1's own, or deletes one younger than D-39's year, then storage refuses it"
  - "Given any Audit log entry or log line, when it is written, then it holds the SubjectId and never the email"
  - "Given every Worker's wrangler.jsonc, when Fermata's node tests (in the gate) read them, then no Worker but Fermata names polyphony-fermata-* or a fermata id placeholder; the deploy-time id check is FER-0004's (FU-450)"
  - "Given a last-used write for a Grant id that does not exist, when it arrives, then nothing is created"
  - "Given a Sign-in link, when it is consumed twice at once or one after another, then exactly one consume succeeds; and when anything sets its used mark back or changes its hash, email or creation time, storage refuses it"
  - "Given an Audit entry whose client name or Scopes hold control, bidi or invisible characters or are oversized, when it is made, then it is refused naming the field, never echoing it"
  - "Given Fermata's code, when it is checked, then it never calls withSession or exec, issues no PRAGMA, builds no SQL from strings, and nothing outside migrations/ holds DDL"
tasks:
  - migrations for subjects, last_used and audit_log, with append-only triggers on audit_log (no update, no replace, D1's own time, delete only past D-39's year)
  - migration for sign_in_links (keyed hash, email, creation time, write-once used mark) and the atomic consumeSignInLink (FU-441)
  - domain types for Subject and AuditEntry as immutable values; event names from the Glossary and decisions
  - shell repository functions over D1 with prepared statements only (recordSubject, recordGranted, appendAudit, recordLastUsed, readAudit, insertSignInLink, consumeSignInLink); tests against local D1
  - D1 declared through infra/modules/storage in the staging and production roots' storage map, with a root test each
  - FU-444's test (a Sign-in link life equal to the Owner's Grant) and the Glossary entries
---

## Intent
Fermata keeps the few facts the OAuth library doesn't: who each Subject is, when each Grant was last used, and an append-only record of what happened to every Grant, so the Owner and each Visitor can see their access and abuse can be spotted (D-09, D-26).

## Notes
- Grants and tokens stay in the OAuth library's store (D-26); these tables never duplicate whether a Grant is live.
- The `sign_in_links` table and its single-use consume are this story's (FU-441, D-245); FER-0003 adds its own columns in a later migration and owns minting, hashing, mailing and the pages (FU-452). Pending owner grants are FER-0007's; retention and Forget me are FER-0010.
- Cadence reports last-used (D-09, CAD-0004) through FER-0004's RPC entrypoint, which calls this story's store.
- Depends on INFRA-0005 only to order the edits to `infra/roots/*`.

## Out of scope
The OAuth wiring (FER-0004), retention (FER-0010) and any page that shows this data (FER-0005).
