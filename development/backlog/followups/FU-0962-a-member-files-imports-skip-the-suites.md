---
id: FU-962
picked_up_by: "Its own fix PR"
status: "open"
---

Found while fixing FU-960, by recording every file the script suites open. `affected.py` counts a crate or edge file as read when a script names it, but not the files that file imports. The deploy and environments scripts load Fugue's and Repertoire's config loaders, which import more of their packages. A change to one of those files checks its own package and not the release suites. The nightly run and the run before production still do.

The files the traces showed that no plan runs the suites for: `load-node.ts` and `runtime.ts` in `edge/packages/fugue/src/`; `load-node.ts`, `api.ts` and `runtime.ts` in `edge/packages/repertoire/src/`; and `edge/packages/wasm-runtime/src/index.ts`.

`lib/merge_reach.py` already follows these imports for another purpose, and `merge/reach.test.sh` (3 seconds) reads far more of both packages, so running only the suites that reach the file may cost less than the whole release row. Measure what an ordinary change to those packages would run before choosing.
