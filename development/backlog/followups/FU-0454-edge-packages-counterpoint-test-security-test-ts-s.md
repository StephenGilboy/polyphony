---
id: FU-454
picked_up_by: "FER-0007 (the next story whose paths hold `edge/packages/counterpoint/**`)"
status: "closed: PR #87 gives the workerd projects in counterpoint and cadence a 20 s testTimeout, and cadence's node project a 180 s hookTimeout"
---

`edge/packages/counterpoint/test/security.test.ts`'s "reaches no raw WASM handle from anything the package returns" takes about 2 s locally, 3.8 s in main's CI (897e213) and 4.5 to 5.2 s in CI on 2026-12-09 against Vitest's 5 s limit: it timed out in four of FER-0002's gate runs (PR #83) and passed in others, before Fermata's tests start. Make it cheaper or give that one test an explicit, justified timeout, without weakening what it checks (as FU-444 for Tonic). Found in FER-0002's build.
