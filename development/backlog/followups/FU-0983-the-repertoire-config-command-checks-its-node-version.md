---
id: FU-983
picked_up_by: "its own small PR"
status: "open"
---

`development/scripts/deploy/repertoire-config-set.sh` checks that `node` is there, not which one. `lib/repertoire-config-set.mjs` runs only when `import.meta.main` is true, and Node 23 and early 24 don't have that, so there the command does nothing and exits 0. Found in the review of PLAT-0025 PR 2, which fixed the same gap in `private-config.sh`.

Fix: compare `node --version` with `.node-version`, as `private-config.sh` does. Done when a test runs the script with another version and sees it refuse, naming both.
