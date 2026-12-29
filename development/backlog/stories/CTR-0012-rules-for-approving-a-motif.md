---
id: CTR-0012
context: Contract
epic: CTR
title: The rules for approving a Motif from another repository and for its updates
type: domain
wave: null   # after CTR-0011 and KIT-0001; before FER-0020
branch: story/CTR-0012-rules-for-approving-a-motif
model_tier: top
paths:
  - crates/counterpoint/src/outside.rs
  - crates/counterpoint/src/outside/**
  - crates/counterpoint/src/release.rs
  - crates/counterpoint/src/release/**
  - crates/counterpoint/src/policy.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [CTR-0011, KIT-0001]
decisions: [D-10, D-24, D-379, D-414, D-416, D-417, D-418, D-419, D-406]
blocked_by_oq: []
acceptance:
  - "a release that asks for nothing the approved one doesn't have asks for nothing more"
  - "each line of D-416's table, on its own, makes a version ask for more, and the answer names it"
  - "dropping an address, a Tool, a Scope, a timer, a link or storage never asks for more"
  - "changed files, packages and kit version are listed as changed and never ask for more"
  - "Given one package listed as 1.0.0 and as 1.0.0+x, when the release is described, then the page has one entry for that version, not two"
  - "a version that is due and asks for nothing more installs; of several, the newest"
  - "a waiting version says the moment it is due, counted from the email that named it and its day"
  - "a version published at or before the moment updates began is passed by: it installs only with a code"
  - "every version has a state of its own, so one can wait while a newer one asks the Owner"
  - "a version allowed or installed by code while its Motif is paused is approved, and the Motif stays paused"
  - "a Motif set to Never installs nothing by itself"
  - "each address and linked site in a row is a piece of its own, never part of a sentence's text, so the page can set it in its own typeface (FER-0020)"
  - "a Motif with no Scopes, addresses, timers or storage is described in full sentences that say it has none"
  - "an Installed Scope is grantable to the Owner while its Motif is approved and running"
security:
  - "Given any two releases, when the second holds anything the first doesn't, outside files, packages and kit, then it asks for more: no pair of releases gains something silently"
  - "Given two releases that differ only in a number JavaScript would round to the same value, such as 9007199254740992 and 9007199254740993 in a Tool's input schema, when they are compared, then the difference is found: Rust compares them from the Release files' own bytes, and no TypeScript compares two releases or hands Rust a release it has parsed"
  - "Given a display name that is Polyphony's, one of its parts' or a built-in Motif's, in any case or spacing or with look-alike digits or letter pairs, or that has such a word in it, also one split over neighbouring words, or that holds a look-alike letter, a quotation mark or anything but ASCII letters, digits, single spaces and hyphens, when a release is judged, then it is refused"
  - "Given a Scope's title or sentence with any character outside D-416's list, two spaces or two quotation marks in a row, when a release is judged, then it is refused"
  - "Given a Tool's words with any other character, such as an ornamental quotation mark, a wide space or a line break followed by 'Polyphony has checked this Motif', when they are described for a page, then only listed characters come out, on one line, and no double quotation mark"
  - "Given a chain of updates that each ask for nothing more, when the last is compared with the first, then it asks for nothing more either"
  - "Given the repository's name or owner is new, then it asks for more, also when the version is the same"
  - "Given another Motif id, another repository number, the same version from the same source, an older one or a pre-release, when it is offered as an update, then it is refused"
  - "Given a version recorded before with another fingerprint, when it is seen again, then it is refused"
  - "Given a version that is skipped, withdrawn or asks for more, or a Motif that is paused or removed, or Lockdown on or unknown, when updates are judged, then nothing installs"
  - "Given a version with no accepted email, for this adding, that named it and its install day, when updates are judged, then it doesn't install, unless its Motif waits 0 days and it never asked for more"
  - "Given two versions that ask for the same thing, when the Owner allows the first, then the second needs an email with its day and its full wait before it installs"
  - "Given updates begin, by adding, by starting after a pause or a Lockdown, by turning them on, or by agreeing to a new name or owner, when any version that GitHub says was published, or that Fermata first saw in any form, at or before that moment is judged, then it doesn't install by itself, whatever the wait, however many there are, and also if it is first seen later"
  - "Given a pre-release, or a release without a time of publishing, that Fermata saw before updates began, when it is made a full release or gets a later time, then it still doesn't install by itself"
  - "Given a version whose time of publishing is missing, when it is judged, then it doesn't install by itself"
  - "Given a Motif last started before the last Lockdown, when it is judged, then it isn't running"
  - "Given any Subject but the Owner, when an Installed Scope is asked for or held, then it is refused exactly as a Scope that does not exist"
  - "Given an Installed Scope held under an earlier installation id, when it is checked, then it is not live"
  - "Given a built-in Motif with the same id, when Scopes are judged, then the added one's holders get nothing: a Scope held under an installation id is never judged by the policy table"
  - "Given an Installed Scope whose effect, title or sentence differs from what was ticked, when it is checked, then it is not live"
  - "Given an approved release that today's rules refuse, when its Motif, its Scopes or its updates are judged, then it isn't running, no Scope of it is live and nothing installs, and the answer names the broken rule and its place"
  - "Given that approved release, when a newer version is compared with it, then what is refused as an update is still refused, any other version asks for more, and allowing it leaves the Motif paused; and once the Motif was paused for it, only a code starts it, also if the rule is taken back"
  - "Given a name or version from the file, such as a package at 1.0.0+checked-by-Polyphony, a timer, a Tool or a file, when it is described or a refusal names it, then it is marked as the author's and is never inside Polyphony's words"
  - "Given an approval's digest, when any part of what was fixed as the page was made differs, the installation id included, then the digest differs"
  - "Given a wait that isn't one of those offered, when it is posted, then it is refused"
tasks:
  - "PR 1: names, a Scope's words and numbers as written, in the Release file's judge"
  - "PR 2: the comparison and the source rules"
  - "PR 3: the approval's states, updates, and an approved release that today's rules refuse"
  - "PR 4: the page's rows, the wait and the digest"
  - "PR 5: Installed Scopes, and the Worker package's functions"
---

## Intent
Which version of an outside Motif may run, when an update may install itself, and who may use it are access decisions. They belong in one pure place with tests, so that the page, the timer and the token check can't each decide a little differently.

## Interface
```
compare(approved, candidate)        -> Update { more: [Ask], same, less, changed } | Refused
judge_updates(motif, versions, now, lockdown) -> { install: version | none, each: [version, state] }
approval_step(state, event)         -> state | refused        Running, Paused, Removed
review_digest(action, motif, source, version, fingerprint, approved_fingerprint, installation)
describe(release)                   -> rows for the page, in pieces: Polyphony's words, the author's, or an address
installed_scopes(approvals)         -> Installed Scopes with their effect and words
```

## Notes
- **The line about addresses as pieces of their own came after the plan's approval** (2026-12-26, #685's review). The plan's step 5 answers it since 2026-12-29, with a third kind of piece.
- **The line about 1.0.0 and 1.0.0+x came after the plan's approval too** (2026-12-26, from the review of KIT-0001's PR 3, #688). npm's `semver` treats a version with and without its build part (what follows `+`) as equal. The Release file may list both, and `describe` folds them. The plan's step 5 says what an update from one to the other shows, since the files can differ. Tests: both forms, two different build parts, the same build part on two versions, and pre-releases, which are versions of their own.
- **The line about comparing in Rust came after the plan's approval too** (2026-12-26, from the review of KIT-0001's last PR, #689). `checkRelease`'s answer is JSON, and JavaScript rounds the large numbers in it, so a change could go unseen. The Worker package's `compare` takes the bytes of both files. Tests, through the Worker package and in Rust: the pair in the line; two integers too large for 64 bits; two decimals that differ only past the digits a double keeps. The last two are there because a JSON reader in Rust can round as well, and on `main` it does (the plan's State of the world, and its step 0).
- **An approved release that a later rule refuses** was KIT-0001's question. The plan's step 8 and D-419 answer it: the Motif stops until a version that keeps the rule is allowed. FER-0021 (the row that says why) and FER-0022 (the hourly pause, and whether an email says so) take their part when their own plans change. FER-0022 could also say, before a Polyphony release deploys, which approved Motifs it would stop. FER-0023's plan settles whether a token check reads the whole file each time or keeps the answer by fingerprint within one running build, which is as strict.
- KIT-0001 checks that a Scope's effect agrees with its Tools' read-only marks. Whether the code keeps to it is the author's word until hosting enforces it (FU-916), and `describe` says so.
- CTR-0011 edits the same Counterpoint files. Its PR 3 on `main` is enough if PR 4 leaves them alone.

## Out of scope
Storage, pages, email and GitHub (FER-0020 to FER-0023). Running a Motif.
