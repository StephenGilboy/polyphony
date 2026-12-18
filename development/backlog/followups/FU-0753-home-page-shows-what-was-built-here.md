---
id: FU-753
picked_up_by: "Its own fix PR"
status: "done: this PR (the section, and the counted facts)"
---

The Owner (2026-12-17): the Home page should show the work, "almost like a carpenter would show off a table on their homepage", so a visitor sees right away that the site's builder can build. From a design board of three options he picked A, "the piece on the bench": a section under the intro and the connect panel with a short paragraph, a row of facts (a number and what it counts) and one or two links, the first one a button. The copy, the facts and the links are the Owner's (D-104): a new optional `showcase` member of the site config variable, and no section when it is left out. A fact can also name a count (`pull-requests`, `rust-tests` or `decisions`) that the deploy fills in from the commit it deploys, so the numbers never go stale and nobody types them; the deploy jobs check out the whole history for it.
