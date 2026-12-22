---
id: FU-789
picked_up_by: "REP-0003"
status: "done (REP-0003; closed by REP-0010, PR 1)"
release: REP-0010
---

Dec 19 security review: repertoire-wasm takes the reader as a plain argument. The TS binding and Worker must build it only from Counterpoint-verified claims, never from Tool arguments. A plan-review line for REP-0003's Worker PR, with a test that a viewer given in arguments is ignored.

Met by REP-0003: the Worker builds the Viewer from verified claims only, and `motif-repertoire/test/domain.test.ts` ("refuses a %s argument, so the Viewer never comes from arguments") tries `viewer`, `owner`, `audience`, `groups` and `subject` on every reading Tool.
