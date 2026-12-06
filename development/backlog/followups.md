# Follow-ups

Filed by stories and reviews; each names the story or trigger that picks it up. Close one by noting the PR that did it. Numbers are never reused.

| Id | Follow-up | Picked up by | Status |
| --- | --- | --- | --- |
| FU-001 | The gate runs INFRA-0001's spike tests and shellchecks `infra/spikes/**` once that PR merges. | First story after INFRA-0001 merges | open |
| FU-002 | Adopt workflow lockfiles (`actions.lock`, `gh actions-lock`) and the "Require lockfile" policy when an action that uses other actions is added, or when PLAT-0005 turns on the policy. | That change, or PLAT-0005 | open |
| FU-003 | Run zizmor's online audits (impostor commits, ref confusion) on a schedule if a third-party action is ever added. | The story adding one | open |
| FU-004 | PLAT-0004's scripts take the story id from the PR, not the branch name (story branches are `claude/...` in agent sessions). | PLAT-0004 | open |
| FU-005 | CODEOWNERS on `.github/**` and `development/scripts/**` with required code-owner review, because the gate can't protect its own files. | PLAT-0005 (HUMAN) | open |
| FU-006 | The boundary rule lets domain code import any relative path that doesn't name `shell` or `node_modules`, so `../index.ts` (a shell entry that re-exports `cloudflare:workers`) passes. Proposed: domain code may import only files inside its own `src/domain/` and an explicit package allowlist (`@polyphony/counterpoint`), checked by resolving each import path, not by matching its text, including package-name redirects (tsconfig `paths`, a wrangler `alias`, `link:` dependencies) and the `@polyphony/counterpoint` package itself. The same resolver should cover Wrangler `rules` (custom module types) when a Worker adds any; the gate already refuses upper-case source extensions such as `.TS` and any tracked `node_modules/` path. | The first story that adds a Worker (CTR-0003 or MOT-0001) | open |
| FU-007 | gitleaks 8.30.1 skips text files whose first bytes look like a binary format (`MZ`, `{\rtf`, `%!`, `!<arch>`, `FWS`/`CWS`, `LZIP`, `MSCF`, `Cr24`), and the history scan skips merge-commit diffs, so a token added while making a merge passes. Add those prefixes to `binary-files.py` and scan merge diffs (`--diff-merges=first-parent`), with a gate scenario. | Next story touching the gate | open |
| FU-008 | Binary files added and removed within a branch aren't checked: run the binary check over every file touched in `base..HEAD`, not only HEAD. Squash-merge keeps them off `main`, but the blob is still pushed to GitHub. | Next story touching the gate | open |
| FU-009 | `binary-files.py` prints a traceback instead of a clear refusal for undecodable paths and gitlinks (it fails closed either way). | Next story touching the gate | open |
| FU-010 | D-37 keeps key rotation on Stephen's machine only, while D-47 has CI generate and write secrets. Decide which rotations CI may run and which stay local, and amend D-37 to match. | OPS-0001 | open |
| FU-011 | Counterpoint's ToolSpec and ToolResult lack three things the MCP spec (2026-07-28) offers and Tonic wants: Tool `annotations` (`readOnlyHint`, `openWorldHint`), an optional `outputSchema`, and `structuredContent` beside the text block. Add them in a minor contract version, with Cadence passing them through. | A CTR story after CTR-0004 (or CTR-0004's plan), before TON-0002 if it fits | open |
| FU-070 | `readiness.md` prose still says "Job Ranker" and "JR"; say Arpeggio and ARP (D-70). Left alone here because PLAT-0003 regenerates that file. | PLAT-0003, or the first story after it merges | open |
| FU-071 | Counterpoint's policy must list `arpeggio:read` and `arpeggio:write` as Private scopes and `arpeggio:rank` as Public (D-71, D-72). | CTR-0005 | open |
| FU-072 | Arpeggio's public and read Tools want `readOnlyHint` and `openWorldHint: false`, an `outputSchema` and `structuredContent`; same need as FU-011. | FU-011's story; ARP-0003 uses them if they have landed | open |
