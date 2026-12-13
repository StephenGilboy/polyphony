---
id: FU-302
picked_up_by: "Whoever runs the gate on an Intel Mac"
status: "open"
---

PLAT-0007: cargo-deny 0.22.3 publishes no x86_64 macOS build (none after the 0.19 series), so `tools.table` has a `none` row for darwin-x64 and the `advisories` step fails on an Intel Mac (CI runs it). If anyone gates on one, build cargo-deny from source there with a pinned `cargo install --locked` in the `tools` step, or drop darwin-x64 from the platforms.
