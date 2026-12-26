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
  - "Given an approved address whose name leads to a private, loopback, link-local or other non-public address, in IPv4 or IPv6, from the start or since the approval, when the Motif fetches it, then nothing reaches that address, the Motif gets the gate's ordinary refusal, and the record says it was refused"
  - "Given an approved address on a host that Polyphony itself serves, in any environment, when the Motif fetches it, then the gate refuses it before any request leaves; if the list of those hosts is missing or empty, the gate refuses every request"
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
judge_request(approved, own_hosts, method, url)  -> the address that matched | refused      pure, Counterpoint
judge_answer(approved, answer)                   -> ok | refused                            pure, Counterpoint
```

## Notes
- Phase 0 tried 23 ways out through the gate, 6 direct connections and 33 disguised links on real Cloudflare. All failed. They are the first tests.
- **Two security lines came after the epic's review** (2026-12-26, from the review of KIT-0001's PR 2, #685): a public name that leads to a private address, and Polyphony's own public hosts. KIT-0001's judge can't see either, and boundary B27 leaves both to this story. The approval in epics/KIT.md doesn't cover them. This story still needs its own plan and plan review before it is built, and that review reads both lines.
- **For that plan, on private addresses.** Cloudflare's docs (read 2026-12-26) say that a deployed Worker's `fetch()` is refused with a 530 when a name leads to one of the private ranges they list. They say it only of a deployed Worker, not of a local one. So the plan says what holds the line: Cloudflare's block, tried from Segue itself on staging, or a check of our own. A check before the request can be beaten by a name that changes in between. It also covers ranges the docs' list lacks, such as `100.64.0.0/10` and IPv4 addresses written inside IPv6.
- **For that plan, on our own hosts.** The list comes from the deploy's config and holds the hosts of every environment, because the approved Release is judged without them. Without the `global_fetch_strictly_public` flag, a Worker's request to its own zone goes straight to the origin and passes by Access and the firewall (same docs). The plan sets the flag as a second layer, or says why not. It also says what happens to another name that points at one of our hosts.
- **Tests for the two lines.** The judge: each own host of each environment, in other capitals, with a trailing dot and with a port; an empty and a missing list; a host that only ends like one of ours, which passes. The gate: names that lead to `127.0.0.1`, `169.254.169.254`, `10.0.0.0/8`, `::1` and `fc00::/7`; a name that is public when approved and private later; a redirect to a private address and to one of our hosts. The private ones also run on staging, from Segue, because a local run can't show Cloudflare's block; the plan adds that file's path to `paths:`. Both guards go into `development/threat-proofs.toml` under B27.
- Which request headers may pass is a short list. An `Authorization` header is the author's to send only if the approval page can say so; this Release format can't, so it is dropped. KIT-0015 changes that.
- The budget is counted in the Durable Object KIT-0007 makes for each Motif.

## Out of scope
Keys the gate adds, and rules about what a request may say (KIT-0015).
