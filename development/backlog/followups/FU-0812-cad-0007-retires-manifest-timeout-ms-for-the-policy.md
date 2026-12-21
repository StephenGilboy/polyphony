---
id: FU-812
picked_up_by: "CAD-0007 PR 2 (done: the per-isolate loader and both constants removed; edge/workers/cadence/test/node/old_names.test.ts fails while either name, a `.manifest(` call outside the probe, or a `within` import from motifs.ts is in src/)"
status: "done"
---

CAD-0006 (plan drift 7, filed as FU-570 in the plan but never written as a file): the probe run waits `probe_timeout_ms` from the Health policy, while the listing path in `edge/workers/cadence/src/shell/motifs.ts` still uses the code constants `MANIFEST_TIMEOUT_MS` and `MANIFEST_RETRY_MS` (`src/domain/limits.ts`). When CAD-0007 moves listing onto the registry, remove both constants and add a source test that fails while either name is still in `edge/workers/cadence/src/`.
