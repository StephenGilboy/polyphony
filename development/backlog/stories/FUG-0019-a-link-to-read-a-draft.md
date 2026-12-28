---
id: FUG-0019
context: Publishing
epic: FUG
title: A link that opens one draft for the Owner to read
status: done
type: security
wave: null   # after FUG-0018
branch: story/FUG-0019-draft-link
model_tier: top
paths:
  - crates/counterpoint/src/policy.rs
  - crates/counterpoint/src/policy/**
  - crates/counterpoint/src/calls.rs
  - crates/counterpoint/src/claims.rs
  - crates/counterpoint/src/version.rs
  - crates/counterpoint/src/visibility.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/src/ids.rs
  - crates/counterpoint/schema/**
  - crates/counterpoint/Cargo.toml
  - Cargo.lock
  - crates/counterpoint/tests/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - crates/fugue-core/**
  - crates/fugue-wasm/**
  - edge/packages/fugue/**
  - edge/workers/motif-fugue/**
  - edge/workers/cadence/src/**
  - edge/workers/cadence/test/**
  - edge/workers/cadence/vitest.config.ts
  - edge/workers/overture/**
  - edge/packages/site-shell/**
  - edge/packages/testkit/src/environments.ts
  - edge/packages/testkit/test/**
  - edge/packages/backup/test/round-trip.test.ts
  - development/backlog/stories/FUG-0018-the-owner-confirms-before-anything-changes-in-public.md
  - development/backlog/pr-notes/FUG-0018.md
  - development/scripts/deploy/**
  - development/scripts/environments/**
  - development/scripts/infra/**
  - development/scripts/tests/**
  - development/live/overture/**
  - development/live/production/**
  - development/self-hosting.md
  - development/runbooks/deploy.md
  - development/runbooks/home-page.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [FUG-0018, CAD-0011, OVT-0011]
decisions: [D-02, D-04, D-10, D-104, D-375, D-381, D-394, D-425, D-462, D-463]
blocked_by_oq: []
acceptance:
  - "Given a draft is stored or restored, then the answer holds a link to it, and fugue.draft_link gives a new one for a draft that exists"
  - "Given the question before a publish, then the agent has been told to give the Owner the link first, and the question names the host of a real draft page, and the slug and the draft code that the page shows"
  - "Given the link, when it is opened on a computer or a phone, then the page says first that this is a draft and not published, then shows the whole draft and how to publish it: go back to the chat"
  - "Given a Post or Page draft, then every word, address, date, tag and code line that publishing it would make public can be read on the page, and each Panel of a Page is named"
  - "Given the draft changed, was published or was deleted, then the old link says that and to ask for a new link, and shows nothing of any draft"
  - "Given a link that has ended or never existed, then the page says that the link doesn't work and to ask for a new one, with status 404"
security:
  - "Given a stored link, then Fugue holds only the SHA-256 of its secret, and the secret is in no log, Copy, KV entry, backup or error"
  - "Given any app, the Owner's agents and the chat included, then the Tool that opens a link is not listed for it, and calling it is refused as an unknown Tool is"
  - "Given a guessed, cut, changed or overlong secret, then the answer doesn't tell it from an ended one, and Cadence's own count for draft pages limits the tries"
  - "Given the page, then it is never kept by a browser or an edge cache, tells search engines to stay away, sends no referrer, runs no script and can't be framed"
  - "Given Lockdown, or Fugue Disabled, then no draft shows"
  - "Given a link inside a draft whose label names another address, then the page shows the real address"
  - "Given the Owner opened a link to one text, when another is stored under the same slug and title and the agent asks to publish that, then the question names another draft code than the page the Owner has open, and no Tool that an app can call gives a code"
  - "Given a question asked while another draft is being stored, or two drafts stored at the same moment, then a question never shows one draft's code with another's version, and no two drafts share a code"
  - "Given a question about something other than the stored draft, such as moving the home Slot of the published version, then it shows no draft code and says what it acts on"
  - "Given a token, the public chat, or claims for the Owner, then none of them can carry fugue:preview, and Fugue refuses it from any Subject but the chat's on the page Grant"
  - "Given an agent gives the Owner a false link, then the question still names the host of a real one, from the deploy's configured origin and never from an argument"
  - "Given any configured host, one that starts with www. included, then the question passes Counterpoint's form check, which isn't loosened"
tasks:
  - the link in Fugue - secret, hash, version, draft code, end - and fugue.draft_link
  - the Page Reach, fugue:preview and the read behind a link; Cadence's readDraft
  - the draft page in Overture, closed on production
  - open it - route, live checks, zone check, threat model
---

## Intent
The Owner reads a draft before saying yes, by clicking a link, on any device and with nothing to sign in to.

## Notes
- The Owner accepted on the board that anyone who holds the link can read that one draft for about a day.
- The Reach comes from D-429 (CAD-0014, on the planning shelf). Whichever lands first brings it.
- The page is made of the parts Overture has today. FUG-0010's reading pages can later replace how a Post looks here.

## Out of scope
- Publishing or editing from the page. It has no button.
- Showing what changed since the published version. The agent can say it from `fugue.show_draft`.
