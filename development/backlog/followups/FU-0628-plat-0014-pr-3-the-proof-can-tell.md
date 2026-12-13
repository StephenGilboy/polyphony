---
id: FU-628
picked_up_by: "PLAT-0014 follow-up"
status: "open"
---

PLAT-0014 PR 3: the proof can tell "did not build before" only for Rust (`cargo test --no-run`). A Vitest file that fails to load on the before tree (it imports something new) reads as "proved", not "proved, weakly". Tell the two apart (for example a `vitest list` run first) if reviewers find it misleading.
