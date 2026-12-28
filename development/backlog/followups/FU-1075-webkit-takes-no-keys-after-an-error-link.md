---
id: FU-1075
picked_up_by: "The next ACC story or fix that touches the error summary of any form"
status: "open"
---

In Playwright's WebKit, a link in an error summary (`<a href="#code">`) moves focus to its field, and the field is the active element, but what is typed next goes nowhere until the field is left and entered again or clicked. Seen on 2026-12-28 with a page of ten lines, so it is the engine and not one of our pages. It holds for every form with an error summary: sign-in, the Owner's code and the Grants page.

Check it in Safari on a Mac and a phone. If it is so there too, a few lines in the shared script can set the caret when a summary link is followed. Without script the pages still say what is wrong, and a tap on the field works.
