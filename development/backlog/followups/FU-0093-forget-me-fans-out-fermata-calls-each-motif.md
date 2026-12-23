---
id: FU-093
picked_up_by: "FER-0010's survey, or a FER story after it; ANT-0007 builds Antiphon's side"
status: "open"
---

Forget me fans out: Fermata calls each Motif that keeps Subject data (Antiphon first) to erase a Subject, through a `forget(subject)` RPC on a binding only Fermata holds, with a short-lived request signed by Fermata's own key that the Motif verifies (D-99; not Scope claims, which only Cadence signs, D-04). Counterpoint defines the request and its check.

A write Cadence is still holding (D-404) can land up to about 30 seconds after it began, so after the erase it asked for: the erase runs again, or checks again, once that time has passed.
