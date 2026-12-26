---
id: FU-333
picked_up_by: "KIT-0002"
status: "open: re-pointed by FUG-0003, then by TON-0002 (the third Motif copies Fugue's async pipeline too; the extraction is FU-404, a `refactor` story right after #75 merges)"
---

MOT-0001: the call pipeline (`src/shell/motif.ts`, `src/domain/call.ts`, `src/domain/config.ts`) is copied into each Motif from `development/templates/motif` and drift-tested against Echo. When the second Motif lands, extract it into a shared package (`@polyphony/motif`) so a fix is made once.
