---
id: FU-858
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

D-378 (2026-12-22): the nightly a11y run 50961600301 on main e0d80af failed one test, `walk:focus-obscured` on `/chat` in WebKit (light, 320 px) at the first two example-question buttons. The same check failed in WebKit only, on a different page each time, in runs 49205022978 (`/privacy`, 1280 px, a link), 50644486003 (`/`, 320 px, a copy button) and 50961600301, and passed on those pages in the runs between. WebKit scrolls a newly focused element into view on a zero-delay timer (`LocalFrameView::scheduleScrollToFocusedElement`), after the key press has returned, so the walk can read a stop's geometry while it is still below the fold, where `elementFromPoint` misses it. Not a page defect. Make the walk wait for that scroll after every Tab and Shift+Tab, with a fixture whose focus scroll lands late, so the check stays as strict as it is.
