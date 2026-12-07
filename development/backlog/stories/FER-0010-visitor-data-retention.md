---
id: FER-0010
context: Access
epic: FER
title: Visitor data retention and Forget me
type: security
wave: null   # after FER-0002 and FER-0005
branch: story/FER-0010-retention
model_tier: top
paths:
  - crates/counterpoint/src/retention.rs
  - crates/counterpoint/tests/retention_*.rs
  - edge/workers/fermata/src/domain/retention/**
  - edge/workers/fermata/src/shell/retention/**
  - edge/workers/fermata/test/retention/**
  - edge/workers/fermata/public/privacy.html
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint-wasm/src/**
  - edge/packages/counterpoint/**
depends_on: [FER-0002, FER-0005, FER-0009]
decisions: [D-39, D-11, D-26, D-30, D-32, D-35]
blocked_by_oq: []
acceptance:
  - "Given a Sign-in link record older than 24 hours, when the daily job runs, then it is deleted"
  - "Given a Visitor whose last Grant ended more than 90 days ago, when the daily job runs, then their email, SubjectId row and last-used rows are deleted"
  - "Given an Audit log entry older than one year, when the daily job runs, then it is deleted"
  - "Given a signed-in Visitor, when they press Forget me, then their Grants are revoked and their email, SubjectId row and last-used rows are deleted at once"
  - "Given an erased Visitor, when the Owner views the Audit log, then their entries show the SubjectId without an email"
  - "Given the sign-in page, when it loads, then it links a privacy note that lists what is kept and for how long"
security:
  - "Given someone who has not signed in as that email, when they ask to erase it, then nothing is erased"
  - "Given a Visitor erased themselves, when any table is searched for their email, then it is not found"
  - "Given the Owner's address, when Forget me is pressed, then the Owner is not erased and is told to use the account instead"
  - "Given the daily job fails part-way, when it runs again, then it finishes the deletions without deleting anything still in its retention period"
tasks:
  - retention.rs in Counterpoint - which records are due, as a pure function of record kind, timestamps and now
  - Fermata scheduled handler (Cron Trigger) and Forget me action
  - privacy note page
---

## Intent
Keep the least personal data for the shortest time, and let a Visitor remove theirs in one step.
