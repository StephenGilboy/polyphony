---
id: OVT-0015
context: Site
epic: OVT
title: Your Lessons - the page where the Owner reads and publishes Lessons
type: edge
wave: null   # after REP-0015
branch: story/OVT-0015-lesson-approval-page
model_tier: top
paths:
  - edge/workers/overture/**
  - edge/packages/site-shell/**
  - edge/workers/fermata/src/domain/pages/**
  - edge/workers/fermata/src/domain/sign_in/**
  - edge/workers/fermata/src/domain/config.ts
  - edge/workers/fermata/src/shell/startup.ts
  - edge/workers/fermata/src/shell/grants_view/**
  - edge/workers/fermata/test/**
  - edge/workers/fermata/wrangler.jsonc
  - development/scripts/environments/**
  - development/scripts/deploy/**
  - development/scripts/infra/**
  - development/scripts/tests/**
  - infra/**
  - edge/packages/testkit/**
  - edge/workers/motif-repertoire/**
  - edge/workers/cadence/test/**
  - edge/packages/repertoire/**
  - crates/repertoire-core/**
  - crates/repertoire-wasm/**
  - development/live/**
  - development/threat-model.md
  - development/threat-proofs.toml
  - development/review/abuse-cases.md
  - development/runbooks/lesson-review.md
  - development/runbooks/deploy.md
  - development/runbooks/owner-sign-in.md
  - development/runbooks/repertoire-restore.md
  - requirements/decisions/**
  - GLOSSARY.md
depends_on: [FER-0013, FER-0019, CAD-0014, REP-0015, OVT-0010]
decisions: [D-44, D-81, D-86, D-87, D-88, D-120, D-121, D-381, D-384, D-386, D-425, D-426, D-429, D-432, D-434, D-436, D-450, D-451, D-452, D-465]
blocked_by_oq: []
acceptance:
  - "Given open Proposals and a signed-in Owner, when the page opens, then it says how many wait and which need care, and Start reading opens the first"
  - "Given a Proposal, when it is open, then the whole text shows on a sheet marked as the proposer's words, at any length and on a phone, with nothing cut or folded"
  - "Given a choice, when it is pressed, then it is kept and the next Proposal opens; Back, Leave it for later and Stop here and confirm all work"
  - "Given a flagged Proposal, then the warning shows above the text and the tick sits beside the buttons"
  - "Given a likely duplicate, then both texts show side by side, one above the other on a phone"
  - "Given a new Theme, then the page says it is new, that it joins the list only on publishing, and which existing Themes are close"
  - "Given a Source label that is new, or on no public Lesson yet, then the page shows the label's own box beside the publish buttons, off at the start, with the rule that it is never a private repository's real name, and the last list shows that it was ticked; the box is needed for either Yes when it is new, and only for 'Yes, for everyone' when it is on no public Lesson yet, and a missing one is named and keeps the boxes already ticked (D-450)"
  - "Given a Source label spelled like a known one, then the page names the known one and offers no Yes"
  - "Given kept choices, when the Owner confirms, then the page lists each one with a way to change it, and takes one Owner code"
  - "Given a choice kept in another tab after the last screen opened, when the Owner confirms, then the list is shown again with it, before any code is asked for"
  - "Given the choices were carried out, then the page says how many were published and turned down, and names each that wasn't carried out, with why"
  - "Given the return from Fermata, then the page moves to an address without the reference, which shows the last result again on every reload, unless it can't check the sign-in, when the reference stays so that a reload can go on"
  - "Every page here has a sign-out button that ends the Owner session, also after the Grants session has ended"
  - "Given nothing waits, then the page says 'Nothing to review.' and how many Lessons are published"
  - "Given Repertoire doesn't answer, then the page says so and keeps its links; choices already made are not lost"
  - "Given a code that was refused, expired or replaced, when the browser returns, then the page says that opening it published nothing new and that unpublished choices are kept, and names the last confirmed list with the time it was confirmed"
  - "Given any return whose result can't be read, then the page says that the last list may have been published, all of it or a part, and to look again before confirming"
  - "Given a code that was used while nothing was sent, as in a Lockdown at that moment, then the page says that the code may be used up and that confirming again asks for a new one"
  - "Given a list that ends after some of it was published, when the browser returns, then the page says what was published and never that nothing was"
  - "Given a choice that was kept, when the next Proposal can't be read, then the page says that the choice was kept"
  - "Given a newer list that hasn't started, then the page says when it was made, and to reload in a minute if its code was just entered or confirm it again if not"
  - "Given the return is opened a second time after its list was published, then the page shows that list as published"
  - "Given a newer list that waits for its code, when the result is reloaded, then the last confirmed list still shows beside it"
  - "Given a kept choice that changed, became flagged or closed elsewhere, when the Owner opens the last screen, then it is named apart with why and the others can still be confirmed"
  - "Given a list that is still being published, then the page says how many are done as of when it loaded, and that it may still be going on, and offers no Finish yet"
  - "Given the code field, then the list beside it is exactly the list the code confirms"
  - "Given a Proposal that changed while it was being read, when a choice is pressed, then no choice is kept and it opens again"
  - "Given any page here, then its title, one main heading, regions, labels, link names and error summary make sense to a screen reader without seeing the page, and never pass the proposer's words off as Polyphony's"
  - "Given the keyboard, when Enter is pressed in a reading form, then nothing is chosen for publishing"
  - "Given a list that was cut off, then the page says what was done, and Finish does the rest without a new code"
  - "Given the page is live on production, when repertoire.approve is called, then it answers how many wait and the page's link, and publishes nothing"
  - "Given a Proposal the Owner's agents handed in, when the page works on production and REP-0006's reader harness has a live report that is current on the day the PR merges, then that PR lifts the core's refusal and the table's, and the Owner can approve it here (D-432, D-465)"
  - "Given a published Lesson that an agent handed in, then where it came from is stored when it is approved, and still there after it is narrowed, withdrawn or restored from a backup"
  - "Given a Proposal that would Supersede a published Lesson, when it is open, and again on the last list, then the page names the older Lesson by its title and says how it will be marked: replaced, narrowed or contradicted"
  - "Given an Evidence site that is new, or on no public Lesson yet, then the page shows that site's own box, by name, beside the publish buttons, off at the start, and the last list shows which were ticked; the box is needed for either Yes when it is new, and only for 'Yes, for everyone' when it is on no public Lesson yet, and a missing one is named and keeps the boxes already ticked (D-451)"
  - "Given this story is released, then the Owner's session works on production: OWNER_PAGES and YOUR_PAGES are on there, their parity-allowed.json entries are gone and the live check no longer expects a 404 at /oauth/confirm, unless an earlier story did this"
  - "Given staging, when the Owner confirms a real list with a fresh code, then the page comes back confirmed, the Confirmation is used once, and a reload shows the result without using it again; the result is in the PR notes before OWNER_PAGES goes on in production"
  - "Your Lessons and Connections share one line of links at the top, only in the Owner's view; Your Motifs joins it with the plug-in page"
security:
  - "Given YOUR_PAGES isn't exactly 'on', when any path under /your/ is asked for with any method and any cookie, then the answer is that of a path nobody owns, and nothing is called"
  - "Given YOUR_PAGES differs between Overture and Fermata, or is on where OWNER_PAGES isn't, then the environments check fails"
  - "Given an agent's Proposal before the PR that allows approving, when a Yes is posted for it, then no choice is kept, and the page offered none; it can still be read and turned down, and the table refuses to approve one for code from before that PR, also after a rollback"
  - "Given PR 8b was released and is reverted, when Repertoire deploys, then the storage check passes with 8b's trigger, and with no text but the two it knows"
  - "Given a published Lesson is withdrawn because it shouldn't have been shared, then the text of the Proposal it came from is emptied in the same batch, and approval requests that name it are deleted; this lands before an agent's Proposal can be approved (FU-1051)"
  - "Given anyone without an Owner session, when they open any of these paths, then the page is the same fixed sign-in page, whether or not Repertoire is live or anything waits, and it never says that nothing was published, that a choice wasn't kept or that a code still works"
  - "Given Proposal text holding HTML, a script, a link, control characters or a fake button, when it is shown, then it is plain text on the proposer's sheet and nothing in it can be pressed or loaded"
  - "Given a cross-site or cross-origin POST, then it is refused and no choice is kept"
  - "Given any of these pages, then it is Cache-Control private, no-store, carries no script, may not be framed, and its forms post only to this site and carry its real origin, in Chromium, Firefox and WebKit"
  - "Given the Owner code field, then it posts to Fermata's own path and Overture never receives the code"
  - "Given the return from Fermata is reloaded, opened again, opened in a second tab, prefetched or asked for with HEAD, then nothing happens twice"
  - "Given Overture's logs, then no cookie, reference, Proposal text or choice appears"
tasks:
  - routes, forms and the signed-out page; then reading; choosing and moving; confirming; the return and results
  - staging opens, with a live check, signed out; then the Owner's pass there; then production opens
  - repertoire.approve answers with the link, and its form is removed
  - a withdrawn Lesson's Proposal is emptied; then agents' Proposals can be approved
---

## Intent
The Owner opens one page, reads each proposed Lesson in full, decides, and confirms once. It is a page to read on, not a form to squeeze a text into (FU-892).

## Notes
**The Owner picked on 2026-12-23** (design board): REP-0015's Notes list the six choices. One code confirms the whole list.

- Every page is Overture's (D-381). The confirm page after a wrong code and the Connections page are Fermata's (D-87), in the same look.
- No JavaScript: each button is a form, so choices are kept on the server and survive a closed tab.
- Links in Evidence show as host and path, in plain text.
- A link opened from Claude Code should carry the Strict cookie, and one opened from another website won't. The signed-out page therefore also links to itself ("Already signed in? Continue"), which does carry it. A person checks this on staging in Safari and Chrome.
- **REP-0004's plan changed this story** (2026-12-26, #693, D-465), after its approval. REP-0004's last PR opens `repertoire.propose`, not this story. This page is the first place where an agent's Proposal can be approved. Plan review rounds 4 and 5 read the lines about that (2026-12-28).
- The paths sit under `/your/`, a new prefix row. They stay closed in each environment until `YOUR_PAGES` is `on` there.
- Accessibility automation is paused (D-354, FU-724). The page is plain HTML with labels, headings and focus order from the start.

## Out of scope
Making a published Lesson private or withdrawing it (the Tools do). The plug-in Motif page. Opening the Shelf Tools on production (REP-0019).
