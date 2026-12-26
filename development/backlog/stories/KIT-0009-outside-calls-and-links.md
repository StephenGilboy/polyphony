---
id: KIT-0009
context: Motif
epic: KIT
title: An added Motif reaches only the addresses, and links only to the sites, the Owner approved
type: security
wave: null   # after KIT-0007 and CTR-0012
branch: story/KIT-0009-outside-calls-and-links
model_tier: top
paths:
  - edge/workers/segue/**
  - crates/counterpoint/src/outside.rs
  - crates/counterpoint/src/outside/**
  - crates/counterpoint/tests/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - development/review/abuse-cases.md
  - edge/packages/motif-kit/**
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [KIT-0007, CTR-0012]
decisions: [D-24, D-38, D-406, D-416, D-457]
blocked_by_oq: []
acceptance:
  - "Given an approved address, when the Motif fetches a path under it, then the answer comes back"
  - "Given an answer with links only to listed sites, or with none, then it passes unchanged"
  - "Given an answer that is refused, then the caller is told that the Motif linked to a site the Owner hasn't approved, without the link"
  - "Given any outside request, then its time, the approved address that matched, its size and its result are kept for 30 days, refusals included"
  - "Given a Motif that used up its budget, then its requests are refused until it refills, and Segue records it"
  - "Given any request or answer, then the kit's stand-in and Segue give the same verdict"
  - "Given text with addresses in it that the author didn't write, when the kit's helper has been over it, then the answer passes and the words are still there"
  - "Given a refused answer, then it is counted"
security:
  - "Given another host, port, scheme or path, a dot segment, an encoded slash or a look-alike name, when the Motif fetches it, then nothing leaves"
  - "Given an approved address that redirects elsewhere, then the redirect isn't followed and nothing the Motif sent goes there"
  - "Given a socket, or any way out but the gate, then it fails, also for a Motif with addresses"
  - "Given a Motif that goes on making requests after it answered, then they count against its budget and are in the record"
  - "Given a link hidden by markup, encoding, an odd scheme, an image, a structured part or an embedded resource, when the answer is judged, then it is refused"
  - "Given a form to the person with a link, or that asks for a code or a password, then it is refused"
  - "Given a pause, a removal, going back or Lockdown, or an address that the wanted version no longer has, when one second has passed, then no request leaves, also when Fermata is slow or silent, and also from a call in progress or code that runs on after its answer"
  - "Given the record of requests, then it holds no path, query, header, body or author's text"
tasks:
  - "PR 1: the address judge and the gate"
  - "PR 2: links and answers, in Segue and the kit"
  - "PR 3: the budget over time and the record"
---

## Intent
"Talks only to these addresses" and "links only to these sites" are the two sentences on the approval page that matter most. This makes them true whatever the code does.

## Interface
```
judge_request(approved, method, url)  -> the address that matched | refused      pure, Counterpoint
judge_answer(approved, answer)        -> ok | refused                            pure, Counterpoint
```

## Notes
- Phase 0 tried 23 ways out through the gate, 6 direct connections and 33 disguised links on real Cloudflare. All failed. They are the first tests.
- Which request headers may pass is a short list. An `Authorization` header is the author's to send only if the approval page can say so; this Release format can't, so it is dropped. KIT-0015 changes that.
- The budget is counted in the Durable Object KIT-0007 makes for each Motif.

## Out of scope
Keys the gate adds, and rules about what a request may say (KIT-0015).
