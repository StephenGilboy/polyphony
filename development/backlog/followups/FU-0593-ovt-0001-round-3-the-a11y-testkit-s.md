---
id: FU-593
picked_up_by: "OVT-0001"
status: "open"
---

OVT-0001 round 3: the a11y testkit's `collectStops` names a stop without an id by a tag path that stops at the first ancestor with an id but writes only that ancestor's tag (`div > button:nth-of-type(1)`), so the selector can match an earlier element: Overture's first accent button resolved to `#copy-url`. Write the ancestor as `#id` (and add a defect fixture with two `div > button` groups). Overture gives its accent buttons ids meanwhile.
