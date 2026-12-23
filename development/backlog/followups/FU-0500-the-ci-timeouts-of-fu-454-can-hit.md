---
id: FU-500
picked_up_by: "the next story that changes each package's `vitest.config.ts`"
status: "done (fix PR): gives every workerd project left on the default a 20 s testTimeout, and the node projects that build in `beforeAll` a 180 s hookTimeout"
---

The CI timeouts of FU-454 can hit the other `cloudflareTest` configs as more tests run in parallel: the Workers fermata, motif-echo, motif-tonic and motif-fugue, and the packages tonic and fugue (see also FU-444 for Tonic). Give their workerd projects the same justified 20 s `testTimeout`, and their node projects that build in `beforeAll` a `hookTimeout` matching `testTimeout`, when each next changes its `vitest.config.ts`, or sooner if one flakes.

Update 2026-12-23: Tonic's first test timed out in CI on PR #538, so OPS-0005 PR 4 did this for the Workers fermata, motif-tonic, motif-fugue and motif-repertoire. Still to do: motif-echo, and the packages tonic and fugue.
