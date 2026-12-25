---
id: FU-817
picked_up_by: "later"
status: "done: fix(FU-817)"
---

FU-804's round 5 review (APPROVE) left four hardening ideas for `development/scripts/lib/merge_reach.py` and the fix-PR merge, none reachable today:
1. The comment stripper removes text between `/*` and `*/` even inside string literals, so an import placed between two such strings would be hidden. Strip comments with a tokenizer that knows strings (or refuse a root file where stripping removes an import-like line).
2. The Rust walk follows `cargo -p` and `path =` dependencies, but not `include!`/`include_str!` of files outside `src/` or workspace-inherited path dependencies (`dep = { workspace = true }` resolved through the root `Cargo.toml`). Follow both.
3. A story PR that brings a file into reach and merges between the fix PR's check and its merge isn't seen (the reach is read from main as it was fetched). Re-read main's tree right before the merge call, or pin the merge to the main sha that was judged.
4. An extensionless relative import that resolves only through `index.*` or extension guessing is followed, not refused; refuse imports without an explicit extension in roots so resolution matches Node's ESM rules exactly.
