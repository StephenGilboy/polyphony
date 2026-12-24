---
id: FU-995
status: "open"
---

`edge/.oxlintrc.json` names, one by one, the testkit modules that Worker source may not import (`claims`, `authority`, `access`). `@polyphony/testkit/evals/*` (OVT-0014 PR 1) isn't among them, so a Worker could import the eval code and the lint would pass. OVT-0014's bundle test will refuse `evals` paths in Overture's bundle, and REP-0006 plans the same for Repertoire's, but a third Worker with evals has nothing.

Done when the lint refuses `@polyphony/testkit/evals` in any `src/`, with a planted import in its test. Better: allow only `environments`, so the next module added is refused without a new line.
