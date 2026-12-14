---
id: FU-723
picked_up_by: "fix(FU-723)"
status: "closed: fix(FU-723)"
---

Stephen (Dec 14): stop the a11y checks until production is live; agents were writing a11y tests and working around a Firefox flake in the full local gate for no gain before launch. D-354: the gate's `browsers` and `a11y` steps are paused (pass, doing nothing) unless `POLYPHONY_A11Y=1`; `a11y-nightly.yml` is disabled in GitHub; the review and plan checklists' a11y items are paused.
