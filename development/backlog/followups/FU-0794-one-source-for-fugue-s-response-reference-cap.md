---
id: FU-794
picked_up_by: "FUG-0006 or the next Fugue story touching motif-fugue's args"
status: "open"
---

One source for the Response reference cap (FUG-0005 code review round 1 (PR 4), note 1). The 36-byte cap (`crypto.randomUUID()`) lives twice: `edge/workers/motif-fugue/src/domain/args.ts` `REFERENCE_BYTES` and `crates/fugue-wasm/src/wire_limits.rs` `REFERENCE`. Expose it through the binding's `limits()` (as the other caps are, e.g. a `withdraw.reference` byte cap) and have `args.ts` read it there, so the two can't drift. Also worth adding with it (note 2): a Worker test on the exact listing-window edge day, so a shell select drifting from `arrived >= listing_since` is caught in `listing.test.ts`, not only in the core's tests.
