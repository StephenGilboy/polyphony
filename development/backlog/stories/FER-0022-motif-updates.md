---
id: FER-0022
context: Access
epic: FER
title: A Motif's updates - wait, tell the Owner, install, and ask when a version wants more
type: security
wave: null   # after FER-0021
branch: story/FER-0022-motif-updates
model_tier: top
paths:
  - crates/counterpoint/src/owner_session.rs
  - crates/counterpoint/src/owner_totp.rs
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/fermata/**
  - development/live/**
  - development/runbooks/incidents/outside-motif-turned-hostile.md
  - development/runbooks/alerts.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - development/review/abuse-cases.md
  - GLOSSARY.md
depends_on: [FER-0021]
decisions: [D-34, D-37, D-414, D-416, D-417, D-419]
blocked_by_oq: []
acceptance:
  - "Given a Motif that waits three days, when a new version that asks for nothing more is seen, then one email says the version, the day it installs, which files changed and that the source may not be what was built, and links to the source's changes and to the Motif's page"
  - "Given that wait has passed and nothing changed, when the hourly run comes, then the version is approved in the old one's place, and the Motif's page says it updated itself"
  - "Given a Motif that waits 0 days, when a version that asks for nothing more is seen, then it installs at that run and no email is sent"
  - "Given a Motif set to Never, then no email is sent about its versions, and one still is about a new name or owner"
  - "Given a version that asks for more, then the email that says so is sent once, not every day"
  - "Given a version that asks for more, then the approved one keeps running, one email says it needs the Owner, and the row says 'Wants your OK'"
  - "Given the page of a version that asks for more, then it shows only what is new and what stays the same, with 'Allow and update' and 'Stay on' the approved version"
  - "Given a waiting version, when the Owner presses Skip, then it never installs, and the next version is judged as usual"
  - "Given a waiting version, when the Owner installs it now with a valid code, then it is approved"
  - "Given a version that can be gone back to (the last five that ran, and the newest approved with a code that ran, D-456), when the Owner goes back to it with a valid code, then it is approved, automatic updates are off until a code turns them on, and the version left behind is skipped"
  - "Given automatic updates are turned back on, or a paused Motif is about to be started, then the page names the newer versions that won't install by themselves"
  - "Given the page where the Owner allows a version, or agrees to a new name or owner, then it names the newer versions that will then be announced, and says that each waits from its own email"
  - "Given the page for going back, then it shows what the older version has more, and which apps lose a Scope"
  - "Given a repository that was renamed, then the Motif's page shows both names, updates stop until a code agrees to the new one, and the email says only that it has a new name, with one link, to the Motif's page"
  - "Given a longer wait, or Never, when the Owner chooses it, then it applies at once without a code; a shorter one takes a code"
  - "Given a Motif with no newer version, then its page says it is up to date and when that was last checked"
  - "Given the source has gone from GitHub, then the page says so, and the approved version is unchanged"
security:
  - "Given a release whose commit is dated in the past, when it is announced, then its wait starts at the email"
  - "Given an email about a version that failed to send, when its days would have passed, then it hasn't installed, the send was tried again on each run, and its wait starts when one is accepted"
  - "Given an email about a Motif, sent or failed, when an Owner Grant is held right after, then the Owner's alarm goes out at once, and the other way round"
  - "Given a waiting version whose release was deleted, or whose Release file changed, when it is due, then it doesn't install"
  - "Given GitHub can't be reached, or answers with something malformed, when a version is due or its code is posted, then nothing installs and no code is counted"
  - "Given a pause, a removal, a skip or Lockdown between the check and the write, then the version doesn't install"
  - "Given the repository now belongs to another account, when a version is seen, then it asks for more, even if it is otherwise the same"
  - "Given a repository that was deleted and made again under the same name, then none of its versions are recorded, and the page says why"
  - "Given six versions that installed themselves and ran since the Owner's last code, when the page for going back is opened, then the version of that code is still offered"
  - "Given a version that was approved and has no record that it ran, then it isn't offered, and a post that names it is refused"
  - "Given a version compared before the approved one changed, when it is due, then it is compared again with what is approved then"
  - "Given a page shown for one version, when its code is posted after a newer one arrived, then only the version shown is approved"
  - "Given a version withdrawn after its page was shown, when Allow or Install now is posted, then it isn't approved and no code is counted"
  - "Given a Motif that was paused, locked down, set to Never or gone back, when updates begin again, then no version published before that, or seen before that as a pre-release or without a date, installs by itself, also with a wait of 0 days, and also when there are more of them than one look records"
  - "Given the Owner agrees to a repository's new name or owner, when versions were published before that, then none of them installs by itself"
  - "Given an email that said a version needs the Owner, when another version is allowed and the first no longer asks, then it doesn't install until an email has named its day and its full wait has passed, also with a wait of 0 days"
  - "Given a Motif that was removed and added again, when a version was announced during the earlier adding, then that email counts for nothing"
  - "Given an author who publishes a version every hour for a week, then the Owner gets at most one email a day about that Motif, and each version that was announced still installs on its day unless skipped"
  - "Given a version that gave way to a newer one, when its number comes back with other bytes, then it is refused"
  - "Given a version whose release notes, tag, file names or new repository name hold links or markup, such as a repository renamed login.example.com, then the email holds none of them"
  - "Given an email about a Motif, then its approved name is in quotes with the repository beside it"
  - "Given the email's links, when they are opened without an Owner session, then they change nothing and show the fixed signed-out page"
  - "Given one Motif whose repository answers slowly or badly, then the others' updates and the run's other work still happen"
tasks:
  - "PR 1: seeing new versions, and what was published before updates began"
  - "PR 2: installing when due"
  - "PR 3: the emails"
  - "PR 4: the page of what is new, Skip and Install now"
  - "PR 5: the wait and going back"
---

## Intent
Motifs stay up to date without the Owner reading every release, and a bad version has to sit in plain sight for days first. A version that wants anything new waits for a yes, however long that takes, while the old one keeps working.

## Interface
```
GET, POST /oauth/motifs/m/<id>/v/<version>   what is new; Allow and update, or Install now, with a code
POST      /oauth/motifs/m/<id>/v/<version>/skip
POST      /oauth/motifs/m/<id>/wait          days, and a code if shorter
POST      /oauth/motifs/m/<id>/back          version, code
```

## Notes
- The rules are CTR-0012's. This story fetches, stores, writes and tells.
- **Which versions ran** is a record that only FER-0024 fills, because only Segue knows. Until then nothing runs, the record is empty and the page offers no version; the tests here fill it themselves.
- **The plan needs a change before the build:** it still goes back to any version that was "approved or ran here". D-417 and the lines above replace that.
- The hourly run is Fermata's existing one, which also expires Grants and sends alerts. It must not lose those to a slow repository.

## Out of scope
Checking that a build came from its source (FU-914). Advisories for bundled packages (FU-917). Loading the new files, which is hosting's.
