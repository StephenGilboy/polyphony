---
id: KIT-0001
context: Contract
epic: KIT
title: The Release file - what a Motif from another repository asks for, judged by Counterpoint
status: done
type: security
wave: null   # can start at once
branch: story/KIT-0001-release-file
model_tier: top
paths:
  - crates/counterpoint/src/release.rs
  - crates/counterpoint/src/release/**
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/src/error.rs
  - crates/counterpoint/src/policy/**
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [CTR-0005, CTR-0008]
decisions: [D-10, D-24, D-61, D-405, D-406, D-408]
blocked_by_oq: []
acceptance:
  - "a Release file that keeps every rule becomes a checked Release, the only way to hold one"
  - "a Release names its Motif, display name, version, kit version, Tool manifest, Scopes, storage, timers, addresses, sites it links to, bundled packages and files, and nothing else"
  - "each Scope the Tools need is listed once with its effect (read or write), a short title and one sentence, and no other Scope is listed"
  - "a Motif that asks for no storage, timer, address or link says so with empty lists, and passes"
  - "a refused file answers with the first broken rule and where it is, in words an author can act on"
  - "a file of a higher format is refused as one this Polyphony is too old for, told apart from a malformed one"
  - "the fingerprint is the SHA-256 of the file's exact bytes, the same from Rust and from the Worker package"
security:
  - "Given a file whose Motif id is reserved or a built-in Motif's, when it is checked, then it is refused"
  - "Given a Motif id that is the name of one of Polyphony's own parts, when it is checked, then it is refused"
  - "Given a Tool or Scope outside the file's own Motif id, when it is checked, then it is refused"
  - "Given a Tool that needs a Scope the list lacks, a listed Scope no Tool needs, a read-only Tool under a write Scope, any other Tool under a read Scope, or a Tool without the read-only mark, when the file is checked, then it is refused"
  - "Given a version that isn't three plain numbers, or a display name that is empty or too long, when it is checked, then it is refused"
  - "Given an address or site that is an IP address, a single-label or local name, holds a port, a user name, a wildcard, a non-ASCII or punycode label, or isn't https, when it is checked, then it is refused"
  - "Given an address whose path holds a dot segment, percent-encoding, a backslash, an empty segment, a query or a fragment, when it is checked, then it is refused, so the text the Owner approves and the prefix that is enforced are the same"
  - "Given an address that doesn't end in a slash, when it is checked, then it is refused, so /v1 can't also mean /v10"
  - "Given bytes that aren't UTF-8 or start with a byte order mark, when they are read, then they are refused, from Rust and from the Worker package alike"
  - "Given a field the format doesn't have, at any depth, or a repeated key, when it is checked, then it is refused by name, never ignored"
  - "Given a listed file whose path leaves the release, repeats another, or sits outside the fixed layout, or numbered table files with a gap, when it is checked, then it is refused"
  - "Given a manifest with a Motif view, when it is checked, then it is refused"
  - "Given a file over the size, count or nesting bounds, when it is read, then it is refused before it is parsed further"
  - "Given author text holding control, invisible or direction-changing characters, when it is checked, then it is refused by the rule manifests already use"
tasks:
  - "PR 1: the reader, the order of checks, format, fingerprint, version, name, manifest, Scopes and effects"
  - "PR 2: storage, timers, addresses and links"
  - "PR 3: packages, files, and property tests over whole files"
  - "PR 4: the Worker package's checkRelease, the exported schema and the Glossary"
---

## Intent
The Owner will approve a Motif from what one file says, and an update installs itself when that file asks for nothing new. So there must be one definition of the file and one judge of it, shared by the author's tools and by Polyphony, that refuses anything it doesn't fully understand.

## Interface
```json
{ "format": 1, "kit": "0.1.0", "version": "1.4.0", "name": "Garden log",
  "scopes": [{ "scope": "garden:read", "effect": "read", "title": "See your garden",
    "says": "Beds, plants, and what needs water." }],
  "manifest": { "contract": "0.2.2", "motif": "garden", "tools": [] },
  "storage": ["database"], "timers": [{ "name": "tidy", "every_hours": 6 }],
  "addresses": ["api.weather.example/v1/"], "links": [],
  "packages": [{ "name": "example", "version": "1.0.0" }],
  "files": [{ "path": "motif.js", "bytes": 1, "sha256": "…" },
    { "path": "sql/0001_beds.sql", "bytes": 1, "sha256": "…" }] }
```
A sketch. The Motif's id is the manifest's, said once.

## Notes
- Built-in Motif ids come from the policy table and `is_reserved`, so a Motif added to Polyphony later is refused without a second list. A name an installed Motif already holds is phase 2's question.
- The version, name and Scopes are here because the approval page shows them (phase 2), so the fingerprint the Owner confirms has to cover them. Comparing the version with the release's Git tag is phase 2's.
- For CTR-0012: a host ending refused later makes an approved Release that uses it unreadable. That story says what happens then.
- For CTR-0012 too: a display name of only U+2800 (blank Braille) or a lone combining mark passes here and shows as nothing. Stricter names are that story's.
- And: npm reads `1.0.0` and `1.0.0+x` as one version, and both can be listed for one package. The approval page shouldn't show them as two.
- No Contract version change: nothing on the wire between Cadence and a Motif is touched.

## Out of scope
Comparing two releases ("asks for more", phase 2). Request-level address rules, secrets and private files (with the part that enforces them, D-406). Panels (FU-898). Reading a release from GitHub.
