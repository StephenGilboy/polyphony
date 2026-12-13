---
id: FU-583
picked_up_by: "`fix(FU-583)`"
status: "closed: `fix(FU-583)` gives `OwnerSubject` a redacted `Debug` with a Counterpoint security test; the `crates/arpeggio-core` assertion is restored after #108 merges"
---

ARP-0002 PR 1 code review (#108): Counterpoint's `OwnerSubject` derived `Debug`, so `{:?}` printed the Owner's SubjectId, which D-72 holds as a secret and ARP-0001's security line says never appears in any error or Debug output. Give it a hand-written `Debug` that prints `OwnerSubject(..)`, as `SubjectPepper` redacts its own; its other derives (`Clone`, `PartialEq`, `Eq`, `Hash`) print nothing, and it has no `Display` or serde. Once #108 merges, restore its `format!("{:?}", owner())` assertion in `crates/arpeggio-core` (the next ARP-0002 PR that touches it).
