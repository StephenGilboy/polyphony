---
id: FU-1022
picked_up_by: "A PLAT story (it changes the merge tooling)"
status: "open"
---

Two pull requests can each be green and still break `main` once both are merged, with no conflict in git. #637 made an argument of a test helper required, and #633, whose branch didn't have that change, added a call without it. `main` was red at `edge-typecheck` from 6ec73a05, and merges stopped until FU-1020's fix.

FU-891 closed the same gap for pnpm lockfiles only: `merged-lockfile.sh` asks whether they still install in the merged tree. Nothing type checks that tree. `edge-typecheck` takes about 10 s once dependencies and the WASM packages are built, but it runs the pull request's code and needs an install, which the lockfile check avoids on purpose, so where it runs is a choice for the plan.

One option is to ask for a new CI run on a head with `main` merged in, only when `main` has changed the same edge package, or one it depends on, since the head's merge base. That leaves other pull requests as fast as they are now. The same gap exists for the Rust crates. Done when a pair like #637 and #633 is stopped before the second one merges, and a pull request that shares no package with what `main` gained waits for nothing new.
