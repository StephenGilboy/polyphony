---
id: FU-510
picked_up_by: "The toolchain bump that stabilises it"
status: "open"
---

PLAT-0010's narrowed Rust steps unify features only across the selected crates, because `resolver.feature-unification = "workspace"` needs `-Zfeature-unification` on cargo 1.100.1. Turn it on (config or `CARGO_RESOLVER_FEATURE_UNIFICATION`) for the gate's Rust steps once a pinned stable cargo supports it.
