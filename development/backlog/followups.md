# Follow-ups

Filed by stories and reviews; each names the story or trigger that picks it up. Close one by noting the PR that did it. Numbers are never reused.

| Id | Follow-up | Picked up by | Status |
| --- | --- | --- | --- |
| FU-001 | The gate runs INFRA-0001's spike tests and shellchecks `infra/spikes/**` once that PR merges. | First story after INFRA-0001 merges | open |
| FU-002 | Adopt workflow lockfiles (`actions.lock`, `gh actions-lock`) and the "Require lockfile" policy when an action that uses other actions is added, or when PLAT-0005 turns on the policy. | That change, or PLAT-0005 | open |
| FU-003 | Run zizmor's online audits (impostor commits, ref confusion) on a schedule if a third-party action is ever added. | The story adding one | open |
| FU-004 | PLAT-0004's scripts take the story id from the PR, not the branch name (story branches are `claude/...` in agent sessions). | PLAT-0004 | open |
| FU-005 | CODEOWNERS on `.github/**` and `development/scripts/**` with required code-owner review, because the gate can't protect its own files. | PLAT-0005 (HUMAN) | open |
| FU-006 | The boundary rule lets domain code import any relative path that doesn't name `shell` or `node_modules`, so `../index.ts` (a shell entry that re-exports `cloudflare:workers`) passes. Proposed: domain code may import only files inside its own `src/domain/` and an explicit package allowlist (`@polyphony/counterpoint`), checked by resolving each import path, not by matching its text. The same resolver should cover Wrangler `rules` (custom module types) when a Worker adds any; the gate already refuses upper-case source extensions such as `.TS` and any tracked `node_modules/` path. | The first story that adds a Worker (CTR-0003 or MOT-0001) | open |
