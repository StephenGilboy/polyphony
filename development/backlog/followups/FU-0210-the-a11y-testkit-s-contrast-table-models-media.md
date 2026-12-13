---
id: FU-210
picked_up_by: "The first story whose token stylesheet has a `prefers-contrast: more` block"
status: "open"
---

The a11y testkit's contrast table models `@media (prefers-contrast: more)` token blocks and checks that borders and the focus indicator strengthen under it (D-124). Until then its token parser refuses that block as unmodelled, so the first stylesheet that uses it picks this up. OVT-0001's `tokens.css` leaves the block out for now; Overture is its first user. ACC-0001 already runs axe and takes a screenshot under `prefers-contrast: more` in Chromium.
