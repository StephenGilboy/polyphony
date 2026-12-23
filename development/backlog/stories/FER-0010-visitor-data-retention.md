---
id: FER-0010
context: Access
epic: FER
title: Visitor data retention and Forget me
status: done
type: security
wave: null   # after FER-0002 and FER-0005
branch: story/FER-0010-retention
model_tier: top
paths:
  - crates/counterpoint/src/retention.rs
  - crates/counterpoint/tests/retention_*.rs
  - crates/counterpoint/tests/schema_export.rs
  - edge/workers/fermata/src/domain/retention/**
  - edge/workers/fermata/src/shell/retention/**
  - edge/workers/fermata/test/retention/**
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/data/retention.json
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/src/**
  - crates/counterpoint-wasm/tests/**
  - edge/packages/counterpoint/**
  - edge/workers/overture/src/domain/legal/**
  - edge/workers/overture/test/**
  - edge/workers/fermata/migrations/0012_retention.sql
  - edge/workers/fermata/src/shell/storage/**
  - edge/workers/fermata/src/shell/oauth/app.ts
  - edge/workers/fermata/src/shell/oauth/log.ts
  - edge/workers/fermata/test/storage/**
  - edge/workers/fermata/test/oauth/**
  - development/scripts/deploy/checks/fermata-d1.mjs
  - development/scripts/tests/deploy/**
  - requirements/decisions/**
  - GLOSSARY.md
  - development/backlog/followups/**
  - edge/workers/fermata/src/shell/grants_view/**
  - edge/workers/fermata/src/domain/grants_view/**
  - edge/workers/fermata/src/domain/pages/**
  - edge/workers/fermata/src/domain/audit/**
  - edge/workers/fermata/src/shell/oauth/routes.ts
  - edge/workers/fermata/test/grants_view/**
  - development/runbooks/retention.md
depends_on: [FER-0002, FER-0005, FER-0009]
decisions: [D-39, D-11, D-26, D-30, D-32, D-35, D-364]
blocked_by_oq: []
acceptance:
  - "Given a Sign-in link record older than 24 hours, when the scheduled retention run runs, then it is deleted"
  - "Given a Visitor whose last Grant ended more than 90 days ago, where a Grant ends at the earlier of its end entry and the longest Grant lifetime, when the scheduled retention run runs, then their email, SubjectId row and last-used rows are deleted"
  - "Given an Audit log entry older than one year, when the scheduled retention run runs, then it is deleted"
  - "Given a signed-in Visitor, when they press Forget me, then their Grants are revoked and their email, SubjectId row and last-used rows are deleted at once"
  - "Given an erased Visitor, when the Owner views the Audit log, then their entries show the SubjectId without an email"
  - "Given the sign-in page, when it loads, then it links /privacy, which lists what is kept and for how long from Counterpoint's table"
  - "Given a Grants session, a Pending owner grant ended more than 24 hours ago, or a retired refresh token of an ended Grant, when the run runs, then it is deleted"
security:
  - "Given someone who has not signed in as that email, when they ask to erase it, then nothing is erased"
  - "Given a Visitor erased themselves, when any table is searched for their email, then it is not found"
  - "Given the Owner's address, when Forget me is pressed, then the Owner is not erased and is told to use the account instead"
  - "Given the scheduled retention run fails part-way, when it runs again, then it finishes the deletions without deleting anything still in its retention period"
  - "Given Forget me was pressed, when any of the Subject's old tokens is used, then it is refused at once, even if removing the library's records failed"
  - "Given a Forget me POST from another site, or with no live Grants session, then nothing is revoked or deleted"
  - "Given the run's logs, then no email or SubjectId appears"
tasks:
  - retention.rs in Counterpoint - which records are due, as a pure function of record kind, timestamps and now
  - Fermata scheduled handler (Cron Trigger) and Forget me action
  - the /privacy rows and the Forget me link in Overture
---

## Intent
Keep the least personal data for the shortest time, and let a Visitor remove theirs in one step.
