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
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/fermata/**
  - development/live/**
  - development/runbooks/incidents/outside-motif-turned-hostile.md
  - development/runbooks/alerts.md
  - development/threat-model.md
  - development/review/abuse-cases.md
  - GLOSSARY.md
depends_on: [FER-0021]
decisions: [D-34, D-37, D-414, D-416, D-417, D-419]
blocked_by_oq: []
acceptance:
  - "Given a Motif that waits three days, when a new version is first seen, then one email says the version, the day it installs and which files changed, and links to the source and to the Motif's page"
  - "Given that wait has passed and nothing changed, when the hourly run comes, then the version is approved in the old one's place, and the Motif's page says it updated itself"
  - "Given a Motif that waits 0 days, when a version that asks for nothing more is seen, then it installs at that run and no email is sent"
  - "Given a version that asks for more, then the approved one keeps running, one email says it needs the Owner, and the row says 'Wants your OK'"
  - "Given the page of a version that asks for more, then it shows only what is new and what stays the same, with 'Allow and update' and 'Stay on' the approved version"
  - "Given a waiting version, when the Owner presses Skip, then it never installs, and the next version is judged as usual"
  - "Given a waiting version, when the Owner installs it now with a valid code, then it is approved"
  - "Given an earlier approved version, when the Owner goes back to it with a valid code, then it is approved, and automatic updates are off until a code turns them on"
  - "Given a longer wait, or Never, when the Owner chooses it, then it applies at once without a code; a shorter one takes a code"
  - "Given a Motif with no newer version, then its page says it is up to date and when that was last checked"
  - "Given the source has gone from GitHub, then the page says so, and the approved version is unchanged"
security:
  - "Given a release dated in the past, when it is first seen, then its wait still starts then"
  - "Given a waiting version whose release was deleted, or whose Release file changed, when it is due, then it doesn't install"
  - "Given GitHub can't be reached, or answers with something malformed, when a version is due, then nothing installs"
  - "Given a pause, a removal, a skip or Lockdown between the check and the write, then the version doesn't install"
  - "Given the repository now belongs to another account, when a version is seen, then it asks for more, even if it is otherwise the same"
  - "Given a repository that was deleted and made again under the same name, then none of its versions are recorded, and the page says why"
  - "Given a version compared before the approved one changed, when it is due, then it is compared again with what is approved then"
  - "Given a page shown for one version, when its code is posted after a newer one arrived, then only the version shown is approved"
  - "Given an author who publishes many versions at once, then the number kept is bounded and the Owner gets one email"
  - "Given a version whose release notes, tag or file names hold links or markup, then the email holds none of them"
  - "Given an email about a Motif, then its approved name is in quotes with the repository beside it"
  - "Given the email's links, when they are opened without an Owner session, then they change nothing and show the fixed signed-out page"
  - "Given one Motif whose repository answers slowly or badly, then the others' updates and the run's other work still happen"
tasks:
  - "PR 1: seeing new versions"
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
- The hourly run is Fermata's existing one, which also expires Grants and sends alerts. It must not lose those to a slow repository.

## Out of scope
Checking that a build came from its source (FU-914). Advisories for bundled packages (FU-917). Loading the new files, which is hosting's.
