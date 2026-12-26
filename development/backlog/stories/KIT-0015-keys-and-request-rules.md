---
id: KIT-0015
context: Motif
epic: KIT
title: An added Motif can use a service that needs a key, without ever holding it
type: security
wave: null   # after KIT-0014, unless the first real Motif needs a key
branch: story/KIT-0015-keys-and-request-rules
model_tier: top
paths:
  - crates/counterpoint/src/release.rs
  - crates/counterpoint/src/release/**
  - crates/counterpoint/src/outside.rs
  - crates/counterpoint/src/outside/**
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/packages/motif-kit/**
  - edge/workers/fermata/**
  - edge/workers/segue/**
  - development/runbooks/secret-rotation.md
  - development/review/abuse-cases.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [KIT-0014]
decisions: [D-24, D-34, D-406, D-416, D-457]
blocked_by_oq: []
acceptance:
  - "Given a Release file of the next format, when it names a key, then it says which address the key is for and how it is sent, and the approval page says that in a sentence"
  - "Given a Motif that needs a key, when the Owner approves it, then the page asks for the key beside the code"
  - "Given a request to that address, then the gate adds the key"
  - "Given a key that was replaced or removed on the Motif's page, then the next request uses the new one, or none"
  - "Given an address with request rules, then the page says what the Motif may ask for there, not only where"
  - "Given a release of the first format, then it works as before"
security:
  - "Given the Motif's code, its answers, errors, records and logs, then none ever holds the key"
  - "Given an address that echoes the request, then the key doesn't come back to the Motif"
  - "Given a key for one address, when the Motif calls another, then the key isn't sent"
  - "Given a request with a field, a query or a header that its rule doesn't list, or a credential of the Motif's own, then it is refused"
  - "Given an update that moves a key to another address or loosens a rule, then it asks for more"
  - "Given an Owner session and no code, when a key is set or replaced, then it is refused"
  - "Given the nightly copies, then the key is in them only sealed"
tasks:
  - "PR 1: the next format, its judge and what counts as more"
  - "PR 2: keeping a key and adding it at the gate"
  - "PR 3: the page"
  - "PR 4: request rules"
---

## Intent
Most services worth connecting want a key. A Motif should be able to use one while a bad version of it still can't take the key, or use it for something the Owner never agreed to.

## Interface
```
"keys":      [{ "name": "weather", "address": "api.weather.example/v1/", "header": "Authorization" }]
"addresses": [{ "to": "api.weather.example/v1/", "allow": [{ "method": "GET", "query": ["city"] }] }]
```

## Notes
- It waits for the first Motif that needs a key. If the first real one does, this comes before that install, and can then start once KIT-0012 is on `main`.
- Whoever builds it settles where the key is kept. Segue is the one that sends it, so the likely answer is Segue, sealed under a key of its own that the copies hold too.
- FU-1039 (links to any site) also needs a new format, so look at it here.
- A service where one address can send data to a stranger (a callback, a redirect, a message) is what request rules are for.

## Out of scope
Signing in to a service on the Owner's behalf (OAuth). Ready-made rules for well-known services.
