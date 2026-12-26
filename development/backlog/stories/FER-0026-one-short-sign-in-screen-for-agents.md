---
id: FER-0026
context: Access
epic: FER
title: One short screen connects an app that may write drafts for the Owner
type: security
wave: null   # after FUG-0019 is on production
branch: story/FER-0026-one-short-screen
model_tier: top
paths:
  - crates/counterpoint/src/policy.rs
  - crates/counterpoint/src/policy/table.rs
  - crates/counterpoint/tests/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/fermata/src/**
  - edge/workers/fermata/test/**
  - development/live/**
  - development/runbooks/owner-sign-in.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [FUG-0018, FUG-0019, FER-0025, FER-0014, FER-0017]
decisions: [D-10, D-34, D-123, D-345, D-379, D-449, D-461, D-462, D-464]
blocked_by_oq: []
acceptance:
  - "Given the Owner connects an app that asks for Public Scopes only, as claude.ai does, then one screen shows the app's name and return address, two sentences on what it can do, a field for the code, Connect and Cancel, and no question and no list of Scopes"
  - "Given a right code and Connect, then the app holds exactly the agents' set, now with fugue:read_private and fugue:write"
  - "Given a wrong code, then the same screen comes back with the error, and nothing is granted"
  - "Given the Owner connects an app that names a Private Scope outside the agents' set, then it gets what it asked for after a code, and the screen says instead that it can do things in the Owner's name without asking"
  - "Given Cancel, then the app is told no and holds nothing"
  - "Given a Visitor, then nothing changes"
security:
  - "Given the agents' set, then every Scope in it that can publish belongs to a Motif whose Tools ask the Owner first, and a test names them one by one: fugue:write only"
  - "Given an app whose details come from a web address, or that returns to a device or an unknown host, then FER-0014's warnings show as today"
  - "Given Repertoire, Tonic or Fugue isn't live, then the agents' set isn't given and the app gets what it asked for"
  - "Given an Agent Grant made before this change, when it is used or refreshed, then it gains nothing"
  - "Given a posted form with extra or changed Scopes, or one from another request, then nothing is granted from it"
  - "Given Lockdown, five wrong codes in an hour, or no authenticator, then nothing is granted, as today"
tasks:
  - the wider set, and the rule for a publishing Scope in it
  - the one screen, with the code on it
  - runbook with the Owner's one reconnect, threat model, Glossary
---

## Intent
Connecting an app takes the Owner one look and one code. Afterwards an agent can do what the Owner asks on the blog, up to the point where the public would see it.

## Notes
- The Owner, 2026-12-26: "I just want to use the Motifs as simply as possible without reading paragraphs of permissions and agreements and terms".
- `repertoire:curate`, `tonic:write` and `antiphon:*` stay out of the set. Visitors' messages hold other people's details and get a decision of their own.
- FER-0018 (a code for every app, chosen) fits this: the agents' set always needs one already.

## Out of scope
- The Grants page, passkeys, and how long a Grant lives.
