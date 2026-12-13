---
id: FU-351
picked_up_by: "The first story after CTR-0007 and CTR-0008 merge that touches either runtime"
status: "closed: the `chore(FU-351)` PR (ARP-0002 plan, PR 0) moves the shared core into `@polyphony/wasm-runtime` (`edge/packages/wasm-runtime`); both `runtime.ts` files are thin adapters over it"
---

FUG-0002: `edge/packages/fugue/src/runtime.ts` is a copy of `@polyphony/counterpoint`'s; extract both into one shared package once CTR-0007 and CTR-0008 (which change `edge/packages/counterpoint/**`) merge.
