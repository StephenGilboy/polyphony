---
id: FU-333
picked_up_by: "KIT-0002"
status: "done: this PR"
---

MOT-0001: the call pipeline (`src/shell/motif.ts`, `src/domain/call.ts`, `src/domain/config.ts`) is copied into each Motif from `development/templates/motif` and drift-tested against Echo. When the second Motif lands, extract it into a shared package (`@polyphony/motif`) so a fix is made once.
