---
id: FER-0027
context: Access
epic: FER
title: The Owner is mailed when the public blog changes
type: security
wave: null   # after FUG-0018 and CAD-0013; follows CAD-0014's PR 3 and FER-0026's PR 2, whose files it edits
branch: story/FER-0027-mail-when-the-blog-changes
model_tier: top
paths:
  - edge/workers/fermata/**
  - edge/workers/cadence/**
  - edge/workers/motif-fugue/test/**
  - edge/packages/testkit/**
  - development/threat-model.md
  - development/threat-proofs.toml
  - development/runbooks/owner-sign-in.md
  - development/runbooks/deploy.md
  - development/runbooks/alerts.md
  - development/backlog/followups/FU-0715-tell-the-owner-about-each-profile-publish.md
  - GLOSSARY.md
  - development/scripts/tests/deploy/unit/losses-world.mjs
depends_on: [FUG-0018, CAD-0013, FER-0007]
decisions: [D-06, D-24, D-30, D-331, D-376, D-404, D-462, D-464, D-467]
blocked_by_oq: []
acceptance:
  - "Given no mail about the blog in the last hour, when a Post or a Page is published or taken down, the home page moves, or a stored version is deleted, then the Owner is mailed at once, whoever's connection it came through, the Owner's own included"
  - "Given a mail about the blog in the last hour, when more changes, then nothing is mailed at once, and one mail within about an hour lists all of it"
  - "the mail says what changed, its name and path, when, and through which connection, then how to end that connection and how to undo each kind of change, and what can't be undone"
  - "Given a call that changed nothing (the question itself, a no, a refusal, an unchanged version) or a draft, a restored draft, a discarded draft or a draft link, then nothing is mailed"
  - "Given a change that Cadence never learned the end of, then the mail says that it may have happened"
  - "Given a mail that can't be sent, then the change stays public, the notice is kept, and every hourly run tries again until a mail has gone"
  - "Given nothing has changed, then the hourly run sends nothing"
security:
  - "Given any holder of fugue:write, when they change the public blog, then a notice is stored before Fugue is called, and there is no argument, order of calls or hang-up that leaves a change without one"
  - "Given Fermata can't store the notice, when one of the five Tools is called, then Fugue isn't called, nothing changes and the answer says so"
  - "Given a call that never reached Fugue, because it couldn't be claimed or signed or the client hung up first, then no notice is left open and nothing is mailed"
  - "Given Lockdown, or a store that was just restored, then a change that went through is still mailed"
  - "Given a flood of changes, then at most two mails go out in an hour, every deletion and take-down is listed before any publish, the same change many times is one line with a count, and what doesn't fit is counted by kind"
  - "Given a harmless change made first, when another follows, then the second is mailed within about an hour, never a day later"
  - "Given a title, a text or an argument written to look like Fermata's own words, a link or a header, then none of it is in the mail: only a slug of the right shape, in no form that a mail app makes a link, fixed words, times and the connection's name in quotes, marked as the app's own"
  - "Given a slug argument of the wrong shape, then the notice is kept without it, and nothing of it reaches the mail or a log"
  - "Given any mail or log line about a change, then it holds no token, Grant id, SubjectId, draft link, draft code or email address"
  - "Given a door other than /mcp (the chat, a page read, an Owner page call), when it is asked for one of the five Tools, then it can't send the call"
  - "Given Fugue's manifest, then every Tool that asks the Owner first is one that Cadence gives notice of and Fermata has words for, and a new one that isn't fails a test"
tasks:
  - Fermata keeps Owner notices and mails them, at once or with the hourly run
  - Cadence gives notice before the five Tools and says how each ended; runbooks, threat model
---

## Intent
If something on the public blog changes and Stephen didn't ask for it, they find out from a mail within about an hour, while mail can be sent, with enough in it to stop it and undo it. It narrows the risk FER-0026 asks them to accept: whoever holds the agents' connection can answer the blog's question themselves.

## Notes
- From FU-715. FER-0026's PR 2 (#755) doesn't wait for this story.
- The mail comes after the change. It doesn't prevent anything.

## Out of scope
- Tonic's `tonic.publish_profile` and `tonic.rollback_profile`: the same path takes them later (FU-715 stays open for them). Lessons are not covered either.
- Drafts and draft links (D-463's accepted risk stays as it is).
- Versions of Pages that can be restored (FU-849).
