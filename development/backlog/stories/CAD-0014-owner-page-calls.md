---
id: CAD-0014
context: Gateway
epic: CAD
title: Cadence's Owner page calls - a closed list of Tools the Owner's own pages may use
type: security
wave: null   # FER-0013 and CTR-0011 are done
branch: story/CAD-0014-owner-page-calls
model_tier: top
paths:
  - Cargo.lock
  - crates/counterpoint/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/cadence/**
  - edge/workers/overture/wrangler.jsonc
  - edge/workers/overture/test/**
  - development/scripts/environments/**
  - development/scripts/tests/**
  - development/threat-model.md
  - development/threat-proofs.toml
  - edge/workers/motif-fugue/test/**
  - development/review/abuse-cases.md
  - GLOSSARY.md
depends_on: [FER-0013, CAD-0011, CAD-0013, CTR-0011]
decisions: [D-02, D-04, D-24, D-37, D-60, D-61, D-82, D-381, D-382, D-386, D-394, D-426, D-429, D-463]
blocked_by_oq: []
acceptance:
  - "Given a live Owner session, when Overture asks for a listed Owner page call, then Cadence calls that one Tool with claims for the Owner that carry only the Scope it needs, and answers its result"
  - "Given an Owner page call that opens a Confirmation, when the Motif answers what is to be confirmed, then Cadence opens it with Fermata from the Motif's own digest and counts, never from anything Overture sent"
  - "Given a confirmed Confirmation, when Overture hands over its reference, then Cadence uses it once and calls the Tool its kind names, with its digest"
  - "Given a Motif that can't fix the list it was asked to, then the page is told so with the Motif's reasons, and no Confirmation is opened"
  - "Given a Motif that can't be called, or Lockdown, when Overture hands over a confirmed reference, then Cadence doesn't ask Fermata to use the Confirmation"
  - "Given a list was carried out, when Overture asks for the last result, then the session alone is enough"
  - "Given a Motif that is Offline, Disabled or slow, when an Owner page call is made, then the answer says which, within the page's deadline, and a slow page call never shuts the Motif for /mcp"
  - "Given a write that runs past the deadline, then it finishes and the answer says to check before trying again (CAD-0013)"
security:
  - "Given claims with a Page Scope but a Subject other than the configured Owner, the chat Subject of a draft link included, when a Tool on the Owner's list is called, then the Motif refuses it before it reads any storage; and given such a Subject, Counterpoint's two ways to make an Owner page call refuse to make one, and Cadence answers as for no session. The claims alone can't tell the Owner from a Visitor, and a Page Scope proves nothing about who is looking (D-463)"
  - "Given FUG-0019's way to build claims for a page that nobody is signed in to, when it is asked for a Scope on the Owner's list, then no call context can be made"
  - "Given a Tool that is not on the list, when Overture asks for it, then it is refused before any Motif is contacted"
  - "Given the Tool that carries out a Confirmation, when it is called over /mcp with every Scope, then it is refused: only claims made for a used Confirmation reach it. The one other way to publish is finishing a list a code already confirmed, within an hour and unchanged (REP-0015)"
  - "Given a cookie or reference of the wrong shape, then the answer is the same as for an unknown one, and Fermata is not asked"
  - "Given arguments or an answer over the size limit, then the call is refused or fails, and nothing larger is passed on"
  - "Given a token path in Counterpoint, when its Scopes include a Page Scope, then no call context can be made"
  - "Given a token request naming a Page Scope, the Owner's included, then it is neither offered nor granted"
  - "Given no session, a refused one, or Fermata not answering, then no Motif is contacted and the answers are the same"
  - "Given Lockdown on or unknown, then no Motif is contacted, also when it lands between using a Confirmation and the call"
  - "Given a call for the Owner's page, then its claims say so, so a Motif and the logs tell it from the Owner's agents, a Visitor and the public page read"
  - "Given any Owner page call, then the cookie, the arguments and the answer appear in no log line"
  - "Given a refusal, a fault or no answer from Fermata, then no answer says that a Confirmation was not used, and Cadence calls a Motif only with a digest it received"
  - "Given a Worker other than Overture, when its config binds the OwnerPageCalls entrypoint, then the environments check refuses it"
tasks:
  - the closed list and the reserved Grant name in Counterpoint
  - the OwnerPageCalls entrypoint for Overture; the plan sets the split
---

## Intent
The site's own pages can read and change the Owner's things for a signed-in Owner, and nothing a page, a browser or a taken-over Overture sends can widen that to another Tool or another person, or publish without a fresh Owner code.

## Notes
- **FUG-0019 built the Reach `Page`** (D-463) for a draft link, where nobody is signed in. The first two security lines are new since then.
- D-386 and OVT-0013 say the Owner's pages are reads only. This story is where writes from a page are allowed, which D-429 (PROPOSED) records.
- The list starts with REP-0015's Tools, which nothing answers until that story. The plug-in Motif page's kind and Tools join in their own story.

## Out of scope
The Owner's view of composed pages (OVT-0013). Any page (OVT-0015).
