---
id: FER-0020
context: Access
epic: FER
title: Your Motifs - look up a Motif in another repository and approve exactly one version
type: security
wave: null   # after FER-0013 and CTR-0012; not served in production until hosting
branch: story/FER-0020-your-motifs-look-up-and-approve
model_tier: top
paths:
  - crates/counterpoint/src/owner_session.rs
  - crates/counterpoint/src/owner_totp.rs
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/fermata/**
  - edge/workers/overture/src/domain/legal/**
  - edge/workers/overture/test/**
  - development/scripts/deploy/**
  - development/scripts/environments/**
  - development/scripts/repo-settings/**
  - development/scripts/tests/**
  - .github/workflows/deploy.yml
  - development/live/**
  - development/runbooks/deploy.md
  - development/runbooks/secret-rotation.md
  - development/runbooks/retention.md
  - development/self-hosting.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - development/review/abuse-cases.md
  - GLOSSARY.md
depends_on: [FER-0013, CTR-0012]
decisions: [D-34, D-87, D-354, D-381, D-414, D-415, D-416, D-406]
blocked_by_oq: []
acceptance:
  - "Given no Motif was added, when the Owner opens Your Motifs, then it says 'You haven't added any Motifs yet.' and offers a field for owner/name"
  - "Given a repository with a release, when the Owner looks it up, then the approval page opens for its newest version, and nothing has run"
  - "Given the approval page, then the repository is its largest text, and it shows the version, its date, a link to the source at that version, and that nobody has checked the code"
  - "Given the approval page, then it says in sentences what the Motif reads, changes, talks to, keeps, runs, links to and that it gets no keys, with the author's words in quotes"
  - "Given what a Motif reads and changes, then the page puts it as what the Motif says its Tools do"
  - "Given a Motif with an address, then the page says it can send anything it knows there, and that this includes whatever an app hands it"
  - "Given the approval page, then every Tool with its full description can be opened on it"
  - "Given a valid Owner code on the approval page, when it is posted, then that version is approved with whichever offered wait was picked beside the code, and the Motif's own page opens"
  - "Given 'Not now', then nothing is recorded as approved"
  - "Given a repository whose Motif is already added, running or paused, when it is looked up, then that Motif's own page opens"
  - "Given nothing is hosted yet, then the approval page and the Motif's page say that nothing runs yet"
  - "Given an approved Motif, then Your Motifs lists it in a row, and its page shows the version, the source, the wait and what it can do"
  - "Given a repository with no release, no Release file, or one this Polyphony is too old for, when it is looked up, then the page says which in words the Owner can act on"
  - "Given GitHub can't be reached, refuses the token or limits it, or no token is set, then looking up says so and everything already approved is unchanged"
  - "Given a repository that GitHub says has moved, when it is looked up, then the page says what was typed and what it is called now"
  - "Given no token is set, when anything is deployed, then the deploy runs and names the setting"
security:
  - "Given no Owner session, when any page under /oauth/motifs is opened, then the answer is one fixed page, the same whatever is installed, that links to sign-in and to itself"
  - "Given a live Owner session and no code, when an approval is posted, then nothing is approved"
  - "Given a code typed for one version, when what Fermata has recorded, or the repository's number, name or owner, or the release at GitHub has changed since the page was shown, then nothing is approved, no code is spent, and the page says what changed"
  - "Given GitHub doesn't answer when an approval is posted, then nothing is approved and no code is counted"
  - "Given a wait that wasn't offered, or two of them, when an approval is posted, then it is refused and no code is counted"
  - "Given a Motif id held by a Motif that isn't removed, when an approval that adds it is posted, then it is refused"
  - "Given two posts of the same approval, when they race, then one approves and the other is refused"
  - "Given Cadence or any other caller of OwnerPages, when it opens or uses a Confirmation of a Motif kind, then it is refused"
  - "Given the general confirm page, when it is given a Motif Confirmation, then it is refused exactly as one that does not exist"
  - "Given a repository whose tag and Release file name different versions, when it is looked up, then it is refused"
  - "Given a version that was recorded before with other contents, also before a removal, when it is looked up or approved, then it is refused and the page says why"
  - "Given a Motif id held by another repository, also by its removed Motif, or by a built-in Motif, when it is looked up, then it is refused and says which name is taken"
  - "Given text typed as owner/name that isn't exactly that, such as a URL, a dot segment or an encoded slash, when it is posted, then it is refused before any request leaves"
  - "Given GitHub answers with a redirect, when it leaves the allowed hosts, or a second one follows, then it is refused, and the token is never sent past api.github.com"
  - "Given an answer over the size or time limit, or one that isn't valid text, when it is read, then reading stops and the lookup is refused"
  - "Given author text holding markup or characters outside D-416's list, when any page shows it, then it is shown as text, in its own box and in Polyphony's quotes, which it can't close"
  - "Given a web address or a linked site on any page about an added Motif, then it is shown in full, set apart from the sentence, in a typeface where 1, l and I differ and so do 0 and O, so that paypa1.com doesn't read as paypal.com"
  - "Given a session that looks up or posts approvals over and over, then the requests that reach GitHub are bounded"
  - "Given a token that isn't a fine-grained one, when anything is deployed, then it isn't used, and the run says so"
  - "Given a look-up that was never approved, when a day has passed, then it is deleted, and no version of an added Motif ever is"
  - "Given a Motif's display name on any page, then it is in quotes with its repository beside it"
  - "Given Lockdown is on, then nothing can be looked up or approved"
  - "Given a cross-site or null-Origin post, then it is refused and no code is counted"
  - "Given any lookup or approval, then no log line holds a repository, a Motif's name, a fingerprint or the token"
  - "Given production, when any path under /oauth/motifs is asked for, then the answer is the one an unknown path gets"
tasks:
  - "PR 1: the Confirmation kinds only Fermata may open, and their tests"
  - "PR 2: the optional token through the deploy, its runbook and rotation"
  - "PR 3: reading a release from GitHub"
  - "PR 4: storage, copies, retention and the privacy page"
  - "PR 5a: Your Motifs and looking up"
  - "PR 5b: the approval page and the code"
---

## Intent
The Owner names a repository, reads on one plain page what a Motif would be able to do, and approves exactly that version with a fresh code. What they read, what they confirmed and what may later run are the same bytes.

## Interface
```
GET  /oauth/motifs                 the list, and the field
POST /oauth/motifs/look-up         repository=fernhill/garden-log   -> 303 to the approval page
GET  /oauth/motifs/add?r=<ref>     the approval page
POST /oauth/motifs/add             reference, wait, code            -> 303 to the Motif's page
GET  /oauth/motifs/m/<motif id>    one Motif
```

## Notes
- The pages were picked from a design board (D-414); build those, with two differences. The name is in quotes with the repository beside it also in the heading and the button, where the board has none. The board's "Nothing else in your Cloudflare account" and "nowhere else" wait until hosting can keep them (FU-916). The sample Motif everywhere, tests included, is Garden log: id `garden`, repository `fernhill/garden-log`, address `api.weather.example`.
- **Add OVT-0015 to the shared line of Owner links** when both exist: Lessons, Motifs, Connections.
- **The typeface line came after the plan's approval** (2026-12-26, from the review of KIT-0001's PR 2, #685). No rule can refuse an address like `paypa1.com`, so the page must let the Owner see it. The site's style sheet already uses a system monospace stack. PR 5b's browser test holds it: an address on the page has a monospace typeface, and a person looks at `paypa1.com` beside `paypal.com` once in Chromium, Firefox and Safari. FER-0021 to FER-0023 show addresses the same way. Whoever takes this off the shelf has the line read with the plan.
- The Release file is D-406's (PR #506); add it to `decisions` once it is on `main`.
- Nothing here installs or runs a Motif. FU-916 lists what hosting owes before production serves these pages.

## Out of scope
Pausing and removing (FER-0021). Updates (FER-0022). Giving an app access (FER-0023). Adding a Motif from anywhere but GitHub.
