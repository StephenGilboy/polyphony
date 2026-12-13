---
id: FU-199
picked_up_by: "ACC-0002, or the next story that touches the testkit's layout checks"
status: "open"
---

The a11y testkit's motion check runs only at 1280 px, so an animation or transition that exists only under a narrow-width media query is never reported, while the text checks at 320 px settle it before measuring (PR #51). Run the motion check at 320 px too.
