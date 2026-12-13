---
id: FU-211
picked_up_by: "The first Worker story with a build"
status: "closed: MOT-0001 (PR #52): Echo's production bundle (wrangler dry run, `--env production`) passes `assertNoTestMaterial`, and its metafile has no input from either testkit or any test or fixture path; every Motif from the template keeps the test (`test/node/bundle.test.ts`)"
---

The first Worker story that builds a production bundle inspects it and fails if the a11y testkit, its fixtures or page registry samples are in it (ACC-0001 security 4; until then edge-lint keeps them out of `src/`).
