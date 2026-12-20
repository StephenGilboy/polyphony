---
id: FU-803
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

FU-724 / D-378 (2026-12-20): with the nightly a11y check back on, Fermata's Grants pages fail it. FER-0010 (Forget me) and FER-0012 (the Authenticator panel, a new authenticator's setup and done pages) were built while a11y was paused (D-354):

- The ARIA snapshots of `/oauth/grants/list`, `/oauth/grants/owner` and `/oauth/grants/backup-codes` predate the Forget me and Authenticator sections, and the two authenticator pages have none.
- On the setup page the Confirm button sits flush on the "Back to your connections" button, which hides the lower part of Confirm's focus rings (focus appearance, and Shift+Tab then lands on the wrong stop); at 320 px the otpauth link wraps and its two rings overlap.
- The setup key is a `figure`, which the virtual reader's landmark walk stops on as a landmark the page never declares.
- A refused confirm empties the code field (D-123 keeps what was typed, as the Owner code forms do).
- The fixture's wrong-code and wait samples take focus on load (error summary, status), so the keyboard walk can't start at the skip link, and the wait sample's title repeats the first's. The wrong code belongs in a form case, as every other Fermata form's does; the form posts to `/oauth/grants/authenticator/confirm`, not its own page, which the testkit's form cases couldn't express.

Fix: a gap between two forms in a row in the shared stylesheet; a plain block and paragraph for the setup key; shorter link words; the typed code kept; the samples moved to a form case with a new optional `action` (where the form posts); snapshots refreshed.
