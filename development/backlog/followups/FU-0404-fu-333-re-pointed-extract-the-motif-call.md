---
id: FU-404
picked_up_by: "A `refactor` story, next after #75"
status: "open"
---

FU-333, re-pointed: extract the Motif call pipeline (`src/shell/motif.ts`, `src/domain/call.ts`, `src/domain/config.ts`) from Echo, Fugue and Tonic into `@polyphony/motif`, with an async runner, a per-Motif args bound and per-Motif config, and update the template and its drift test. Start right after #75 (CAD-0002) merges, since it changes the template and Echo.
