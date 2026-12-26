---
id: FER-0025
context: Access
epic: FER
title: The Owner's agents can also read the Owner's profile and blog
type: security
wave: null   # after FER-0017
branch: story/FER-0025-agents-read-profile-and-blog
model_tier: top
paths:
  - crates/counterpoint/src/policy.rs
  - crates/counterpoint/src/policy/table.rs
  - crates/counterpoint/tests/**
  - crates/counterpoint-wasm/src/**
  - crates/counterpoint-wasm/tests/**
  - edge/packages/counterpoint/**
  - edge/workers/fermata/src/domain/**
  - edge/workers/fermata/test/**
  - development/runbooks/deploy.md
  - development/runbooks/owner-sign-in.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [FER-0017]
decisions: [D-10, D-34, D-345, D-379, D-449, D-461]
blocked_by_oq: []
acceptance:
  - "Given the Owner answers yes for an app and enters the code, then the Grant holds exactly fugue:read, repertoire:propose, repertoire:read, repertoire:shelf and tonic:read, whatever the app asked for"
  - "Given that Grant, when it is refreshed naming the Public Scopes, one of its Scopes or none, then the new token holds all five and nothing more"
  - "Given the consent page's yes, then one sentence says that the app can read the Owner's profile, blog and Lessons, keep notes and propose Lessons, and that it can't publish; and the list marks each Scope the app didn't ask for"
  - "Given a Grant that holds exactly the five, when the Grants page is opened, then it says the Grant is for the Owner's agents"
security:
  - "Given the agents' set, then it holds no Scope that can publish, and the only writes in it are repertoire:shelf and repertoire:propose"
  - "Given Tonic, Fugue or Repertoire isn't live in the environment, then the choice isn't offered, and a posted yes grants nothing"
  - "Given an Agent Grant made before this change, when it is used or refreshed, then it never gains a Scope it wasn't given, it keeps its three until it is revoked or ends, and the Grants page no longer names it as the agents'"
  - "Given an Agent Grant, when Tonic, Fugue or Repertoire stops being live, then its tokens are refused and its next refresh ends it"
  - "Given a Visitor, then nothing changes: no question, and never a Private Scope"
tasks:
  - the set, its tests and its doc comments in Counterpoint
  - the yes answer's words, and Fermata's tests and samples
  - the runbook with the Owner's reconnect, the threat model and the Glossary
---

## Intent
The Owner's agents can't read the Owner's own public profile or blog through the connection made for them, though any stranger's app can. They should be able to, without gaining anything that isn't public already or any way to publish.

## Notes
- The Owner said yes on 2026-12-26.
- It doesn't wait for the larger question, how agents use the Owner's own Tools and what the sign-in page then looks like. The Owner has picked that design, and it gets its own story.

## Out of scope
- Any write to Fugue or Tonic, and any Private read of theirs.
- A simpler consent page beyond the one sentence that has to change.
