---
id: FU-802
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

FU-724 / D-378 (2026-12-19): with the nightly a11y check back on, Overture's pages built while a11y was paused (D-354) fail outside /chat. On `/` the site links in the intro (`.links a`) are 44 px tall but only as wide as their text, so a short link ("Blog") is 38.4 × 44 CSS px, under D-88's 44 × 44. The committed ARIA snapshots of `/privacy` and `/terms` predate the Antiphon section, the Grants page session and refresh-token rows and the terms' new "Last changed" date. Give `.links a` a 44 px minimum width (as the footer's links already have) and refresh the four snapshots. The `#about-site` overlap the text-spacing check reports on every page is the testkit false positive OVT-0007 PR 1b (#382) fixes; `/chat` is OVT-0007's. Fermata's pages are FU-803's.
