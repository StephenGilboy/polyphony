---
id: FU-823
picked_up_by: "Its own fix PR"
status: "open: #463 fixed the timing; close on the first green nightly a11y run after it"
---

OVT-0007 (2026-12-20): the nightly a11y run 50644486003 (dispatched on `main` 480d4c5) failed one non-chat test: `/` (sample 0) in WebKit at 320 px, light, indigo, reduced motion, reports `walk:focus-obscured` at `main > section > ul > li:nth-of-type(1) > button`, "the focused element is covered by another element". By the markup in `render-html.ts` that selector is the first question's Copy button (`.copy-question` in the `questions` list); the accent choices are not in list items. Chromium and Firefox pass the same page, and all 32 `/chat` tests passed in that run; Fermata's a11y step was cut off (SIGTERM) when Overture's failed, so the nightly showed no other result for Fermata.

Find out first whether the button is really covered at 320 px (the Copy button sits after the question text, so a long question can wrap it under something) or whether this is the WebKit scroll timing FU-721 describes for text fields (the walk measures before the scroll settles). Fix the layout if it is real; if it is timing, fold it into FU-721's testkit fix and add a button below the fold to its fixture. Done when a nightly a11y run on `main` has `/` green in all three browsers.
