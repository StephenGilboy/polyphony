---
id: FU-142
picked_up_by: "CTR-0007"
status: "done (CTR-0007: `accept_manifest` refuses `cadence`; `checkCall` checks availability after the Scope)"
---

CTR-0007, from CTR-0004: the binding-name half of reserving `cadence` is done (`motif_for_binding` refuses `MOTIF_CADENCE` with `ReservedMotif`). `accept_manifest` takes a `MotifId`, so until CTR-0007 adds its half the reservation holds only if the shell maps bindings through `motif_for_binding`; a test in `calls_behaviour.rs` pins that `accept_manifest(cadence, ..)` is accepted today, so CTR-0007 flips it on purpose. CTR-0007 also puts availability after the Scope check in the call path, so D-60's order stays in Counterpoint.
