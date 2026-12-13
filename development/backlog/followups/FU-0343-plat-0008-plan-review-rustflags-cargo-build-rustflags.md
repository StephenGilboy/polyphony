---
id: FU-343
picked_up_by: "The next story that changes `check.sh`'s cargo steps"
status: "open"
---

PLAT-0008 (plan review): `RUSTFLAGS`, `CARGO_BUILD_RUSTFLAGS`, `CARGO_ENCODED_RUSTFLAGS` and `rustflags` in a `.cargo/config*` can also turn off overflow checks or debug assertions for the gate's `cargo test` (`-C overflow-checks=off`, `-C debug-assertions=off`). `check.sh` should clear the inherited variables and the gate should refuse a committed `rustflags`, as PLAT-0008 does for `CARGO_PROFILE_*` and profile keys. The gap predates PLAT-0008.
