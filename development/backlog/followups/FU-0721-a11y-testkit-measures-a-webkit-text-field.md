---
id: FU-721
picked_up_by: "Its own fix PR"
status: "open: #463 waits for the scroll after every Tab; close on the first green nightly a11y run after it"
---

a11y testkit (FER-0008 PR 4, Dec 14): in WebKit, Tab onto a text field below the fold scrolls it into view a moment after focus moves, so the keyboard walk measures the field at its old place, off-screen, and reports `walk:focus-obscured` (and at 320 px `focus:focus-appearance`). Checkboxes and buttons scroll at once and pass. Seen on Fermata's verified Grants page with the backup field under four Grant panels; the page now puts the backup section first, so the field needs no scroll. Fix in the testkit: after Tab, wait for the scroll to settle (two animation frames, or until scrollY stops changing) before `stopGeometry`, and add a fixture page with a text field below the fold.
