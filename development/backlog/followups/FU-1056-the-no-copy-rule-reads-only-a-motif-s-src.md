---
id: FU-1056
picked_up_by: "Its own fix PR (a gate script, so the full gate and an Owner path)"
status: "open"
---

The gate refuses a Motif whose `src/` names `verifyClaims` or `authorizeCall`, so that the call pipeline stays in `@polyphony/motif` alone (KIT-0002, `checkNoCopy` in `development/scripts/edge/domain-imports.mjs`). A file beside `src/`, such as `motif-fugue/lib/x.ts`, that `src/` imports isn't read, so a copy there passes. Read every source file of the Motif's folder except `test/` and `node_modules`. A name put together at run time, or an escaped letter in the import, also passes. That takes intent and is a reviewer's to see. From #700's code review, note 1.
