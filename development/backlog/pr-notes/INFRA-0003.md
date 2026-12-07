# PR notes: INFRA-0003 Environment config and naming for every Worker

## What was built
- `edge/packages/testkit` (`@polyphony/testkit`, private): `src/environments.ts` holds the environment facts once: `ENVIRONMENTS` (`local`, `staging`, `production`), `DEPLOYED_ENVIRONMENTS`, `hostFor` (`polyphony.test` for local, reserved and never resolving; staging's and production's from the deploy config since the D-104 change below), `originFor`, `mcpResourceUrl` and `audienceFor` (the full `https` MCP URL is the token audience, D-46), `workerName` (`polyphony-<component>-<env>`), `COMPONENT_RE`, `ROUTE_TABLE` (D-44 with D-80/D-81's Overture rows, prefix and exact paths) and `routesFor`, and `AUDIENCE_FIXTURES` for CAD-0003. Erasable TypeScript with no imports, so the Node checker imports it directly; errors are values. `typecheck` is `tsc -p .`, `test` is `node --test`.
- `development/scripts/environments/` (Node `.mjs`, no dependencies):
  - `lib/jsonc.mjs`: strict JSONC reader (comments and trailing commas only; refuses duplicate keys at any depth, a BOM, trailing text, non-JSON values, nesting past 64).
  - `lib/rules.mjs`: `checkWorker` and `checkAll`, 24 named rules (see the README's table): names, explicit `workers_dev`/`preview_urls` false, `POLYPHONY_ENVIRONMENT`, exactly staging and production envs, routes equal to the table (order-free), `whole-host-route`, route shape, same binding names everywhere, explicit resources in deployed envs, references named for their own env, no id or name in two environments across all Workers, `services[].entrypoint` (D-82), refused keys (`account_id`, `previews`, `remote`, `preview_*`, ...) and a key allowlist that points to the README.
  - `lib/guard.mjs`: `planWranglerCall`: one `--env staging|production` (four spellings), `CLOUDFLARE_ENV` refused if set, a command list with a flag allowlist each, override flags refused with reasons; the planned call adds `--config`, `--no-x-provision --no-x-auto-create` and `--strict` for `deploy`.
  - `lib/tree.mjs`: reads `edge/workers/*/` and runs the rules (shared by the checker and the guard); also refuses `wrangler.toml`/`wrangler.json`, a missing `wrangler.jsonc`, a bad directory name, tracked `.wrangler/` paths and a present `.wrangler/deploy/`.
  - `check.sh` (the stable entry INFRA-0002's gate step will run; exit 0/1), `check-workers.mjs [root]`, and `wrangler.mjs <worker-dir> <args>` (the guard: redirect check up to `/`, tree check, plan, `.env*`/`.dev.vars*` check, then `pnpm exec wrangler` from `edge/`, exit code passed through).
  - `README.md`: the shape, every rule and why, the allowlist, how to add a key, and how to run the check and the guard.
- `development/backlog/STORY-TEMPLATE.md`: `security` in the `type` list (FU-012) and a Notes line pointing Worker stories to the README.
- Story updated from the approved plan; plan updated with the round-2 notes and "Changes during build".

### Round 1 fixes
- Blocking 1 (value flags smuggling a flag): `lib/guard.mjs` refuses any flag value, inline or the next argument, `--env` included, that starts with `-`. New scenario `given_a_value_flag_whose_value_is_another_flag_...` covers `--message=--temporary`, `--tag=--name=...`, `--message=--route=...`, `--message=--x-provision`, the two-token form, `-c`, a bare `-`, `versions deploy --version-id`, `tail --search`, `--env=--temporary` and `-e --env=production`; it failed before the fix.
- Blocking 2 (symlinked Worker directories): `lib/tree.mjs` reports any entry under `edge/workers/` that isn't a real directory (symlink or file) as `not-a-directory` and returns the real paths it checked; `wrangler.mjs` refuses a Worker path that is a symlink or not a directory, uses its real path, and refuses unless that path is one `checkTree` read. New scenario `given_a_symlink_or_file_under_edge_workers_...` covers a symlink to an unchecked Worker, a symlink to the checked Cadence directory and a plain file, for the gate and the guard; it failed before the fix.
- Notes: the README's residual and FU-105 now name D1 `database_id` alongside KV ids; the `wrangler-state` row says the check looks in each Worker's directory and the guard walks up. The README's rule table and guard steps describe both fixes.

### Post-review change for D-104
After round 2's APPROVE, D-104 merged on `main` ("Nothing of the Owner's is forced on someone who deploys Polyphony"; FU-204 names this story's config check), and the gap review flagged the hardcoded hosts in `environments.ts`. Changed, tests first:
- `edge/packages/testkit/src/environments.ts`: no deployed host or zone in code. `HOST_PLACEHOLDER`/`ZONE_PLACEHOLDER` (`{{host}}`, `{{zone}}`) and `routeTemplateFor` give what a committed `wrangler.jsonc` holds; `hostFor`, `originFor`, `mcpResourceUrl`, `audienceFor` and `routesFor` take a `Hosts` for staging and production and return an error value without one. `readHosts` and `readDeployConfig` read the deploy config from variables (`HOST_VARS`, `IDENTITY_VARS`, `DEPLOY_CONFIG_VARS`): both environments' hosts and zones, and the Owner's display name, site name, email, SubjectId, Access identity, licence holder, content licence and licence-request pointer. Refused: missing, empty, placeholder or control-character values, a host that isn't a lower-case DNS name or isn't in its zone, staging on production's host, reserved names, and any value of `SAMPLE_DEPLOY_CONFIG` (Example Owner on example.com, marked synthetic). Errors name variables, never values. `AUDIENCE_FIXTURES` is built from the sample.
- Checker: `route-host-placeholder` (every committed route is `{{host}}/...` on `{{zone}}`), `route-table` against the template, `generated-config` (no tracked `wrangler.deploy.<env>.json`).
- Guard: refuses a call without a complete, non-sample deploy config; writes `<worker>/wrangler.deploy.<env>.json` (exclusive create) with only that env and its routes on the configured host and zone (`deployConfigFor`), passes it with `--config`, and removes it afterwards, also when wrangler fails.
- README: the shape with placeholders, a table of every variable with its sample value, the new rules and guard steps. Fixtures and tests use placeholders and a fictional `owner-fixture.net` config; no file in the story's paths names the upstream Owner or host.
- Story: acceptance 4 and the testkit line reworded, one acceptance and one security line added, `decisions:` gain D-44 and D-104. Follow-ups: FU-107 closed, FU-101 updated, FU-108 filed (INFRA-0004 sets the variables per GitHub Environment).

## How it's tested
- `development/scripts/tests/environments/environments.test.sh` (gate `suites` step, offline, about 20 seconds): 30 scenarios, 15 security first (after the D-104 change). A good fixture tree (Cadence with routes, KV, D1, R2 and a service; Overture in JSONC with comments and trailing commas, five routes including the exact `/`, and the `PublicChat` binding; a Motif with none) passes; every refusal is a mutation of a scratch copy that must exit non-zero and name its own rule (and usually the offending value). Guard scenarios run against a fake `pnpm` on `PATH` that records its working directory and argv; the good-call scenario pins the exact argv. The real tree passes ("nothing to check" today), and `check.sh` exits 0 on pass and 1 on fail.
- `edge/packages/testkit/test/environments.test.ts` (gate `edge-test`, `node --test`): 27 tests: hosts from config (an error value without it), origins, MCP URLs, Worker names, error values, the committed route template, each route row, staging equals production but for the host, no whole-host route, Motifs and local have none, the deploy config's variables, sample and refusals, host shape and zone, audiences differ and are `https`, `AUDIENCE_FIXTURES` agrees with the sample.
- Not tested here: anything against real Wrangler (not installed in `edge/` yet; FU-102, FU-103), and the KV-id residual below (FU-105).
- Locally (Node 26.14.0, pnpm 12.26.0): `check.sh --fast` and the full `check.sh` (results in the PR description).

## Deviations from the approved plan
See the plan's "Changes during build". In short: D-44 can't be in `decisions:` until PR #16 merges (lint), so the story's Notes name it (FU-107); `development/scripts/tests/gate/gate.test.sh` added to `paths:` for a one-line fix (its "no edge packages" case now removes the testkit from its scratch copy); `lib/tree.mjs` added; the `.wrangler/` rule refuses tracked paths and `.wrangler/deploy/`, not local `wrangler dev` state; the guard uses a per-command flag allowlist and refuses positionals that could name another Worker; the guard is started as `node -- wrangler.mjs`.

## New dependencies
- `@types/node` 26.6.11 (devDependency of the testkit; with `undici-types` 8.9.0 under it): types only, no code at runtime, no install script. Needed for `node:test` and `node:assert` in the testkit's tests. `pnpm audit`: no known vulnerabilities.

## Blockers
None for merging. The route table follows D-44 (merged with PR #16); if it changes, `ROUTE_TABLE` and its tests change and nothing else. D-104 is PROPOSED on `main`; this PR follows it.

## Surprises
- Node 26 looks for `--env-file` anywhere in its argv, even after the script name, and exits 9 when the file is missing (an existing file was not loaded in a quick check). So the guard is started as `node -- wrangler.mjs ...`; without `--` a `--env-file` call still never runs wrangler.
- The gate suite's "edge workspace with no packages" case relied on the repo having none; the first edge package broke it.
- The backlog lint refuses a decision id without a heading on `main`, so a story can't cite a PROPOSED decision that is still in another PR.
- Residual (known, from the plan): a staging config naming a production KV namespace's id that appears nowhere else in the repo can't be caught offline; FU-105 has INFRA-0004 look ids up before deploying.

## Code review

### Round 1: CHANGES (2026-12-07)
Read the story, the plan (rounds 1-2 and "Changes during build"), D-46, D-47, D-44 on PR #16's branch (the `ROUTE_TABLE` matches it row for row, Overture's five D-80 rows included, prefix and exact), the pr-notes and the full diff. Ran `environments.test.sh` (23 passed), the testkit's `node --test` (14 passed), `backlog-lint.py` (exit 0) and `gate.test.sh` (33 passed). Mutations in a scratch copy: dropping the cross-environment `shared-resource` check, the guard's tree check, and the `remote` refusal each turned the suite red. Paths stay inside `paths:`; ids in fixtures are placeholders; no secrets, addresses or private links. The JSONC reader is sound (duplicate keys compared after unescaping, BOM, trailing text, bare words and bad numbers refused, depth capped). The rules match the 24 in the README, and the `gate.test.sh` change is the minimal one its case needs.

Blocking:
1. **The guard lets a value flag smuggle another flag past it.** `lib/guard.mjs:120-126,144-146`: an inline value (`--message=--temporary`, `--tag=--name=polyphony-cadence-production`, `--message=--route=stephengilboy.com/*`, `--message=--x-provision`) is re-emitted as two tokens (`--message`, `--temporary`), and Wrangler's parser reads the second as a flag. Checked with `planWranglerCall`: all four return `ok: true`. Fix: refuse any value (inline or next token) that starts with `-`, or emit value flags as one `--name=value` token; add a scenario per form.
2. **A symlinked Worker directory skips the gate and still deploys.** `lib/tree.mjs:41` skips anything `lstat` doesn't call a directory, so `edge/workers/evil -> elsewhere` (git tracks symlinks) is never checked, while `wrangler.mjs:195-198` follows it with `statSync`. Reproduced: a symlinked Worker with `workers_dev: true` gave "1 Worker(s), no findings" and the guard ran `wrangler deploy` with its config. Fix: report any non-directory entry under `edge/workers/` (symlinks included) as a finding, and have the guard `realpath` the Worker directory and refuse unless it is a real directory that `checkTree` checked under that root; add both scenarios.

Notes (non-blocking):
- The FU-105 residual applies to D1 `database_id` as well as KV ids (the name is checked, not the id the deploy uses); say so in FU-105 or the README.
- The gate checks `.wrangler/deploy` only in the Worker's directory; the guard covers the walk up. The security line reads as if both did; fine as the plan's change explains, but worth one README line.

### Round 2: APPROVE (2026-12-07)
Reviewed the fix commit `57bb619` and the merge of `main` (`b49945d`, which brings only other stories' files; nothing in this story's paths changed). Ran `environments.test.sh` (25 passed), the testkit's `node --test` (14 passed), `gate.test.sh` (33 passed) and `backlog-lint.py` (exit 0). All changed paths stay inside `paths:`; no test skipped, no lint weakened, no secrets, addresses or private links.

Round-1 blocking items:
1. Fixed. `lib/guard.mjs` `takeValue` refuses any value, inline or the next argument, `--env`/`-e` included, that starts with `-`. Mutation (drop that check) turns `given_a_value_flag_whose_value_is_another_flag_...` red on `--message=--temporary`.
2. Fixed. `lib/tree.mjs` reports every non-directory entry under `edge/workers/` as `not-a-directory`; `wrangler.mjs` refuses a symlinked or non-directory Worker path, takes its real path and requires it among the directories `checkTree` read. Mutations (skip the finding; drop the guard's `lstat` check) each turn `given_a_symlink_or_file_under_edge_workers_...` red.

Round-1 notes: both addressed (README residual and FU-105 name D1 `database_id`; the `wrangler-state` row says where the check and the guard look).

Notes (non-blocking):
- The guard's `dirs.includes(workerDir)` check survives mutation: once the `lstat` check and the `not-a-directory` finding are in place, no scenario reaches it. It is sound defence in depth (for example a case-different path on a case-insensitive disk), so keep it; a test isn't needed.

### Round 3: CHANGES (2026-12-07)
Post-review D-104 change only: `65ffcc5` (tests) and `1b34d5c` (code), plus the main merges `4c05b24`, `ad3fb34`, `a0844ee` and `4e34c4e`. Ran `environments.test.sh` (30 passed), the testkit's `node --test` (27 passed) and `tsc -p .`, and `backlog-lint.py` (exit 0). `gate.test.sh`: 37 passed, 2 failed. Both failures are the whole-gate cases, and both fail at `tools` because the Playwright CDN is blocked in this sandbox, not because of this branch.

D-104 and FU-204 are met. `environments.ts` has no deployed host or zone. Committed routes must be `{{host}}`/`{{zone}}` (`route-host-placeholder`). The guard needs every host, zone and identity variable on each call, with no fallback. It refuses missing, empty, placeholder, control-character, reserved, out-of-zone, shared-host and sample values, and its errors name the variable, never the value. It writes a per-env config (`wx`, mode 0600), passes it with `--config` and removes it in `finally`. The only sample is `Example Owner`/`example.com`, clearly marked synthetic. Fixtures use the fictional `owner-fixture.net`. Nothing in `crates/**` or `edge/**`, and no code or test in the story's paths, names the upstream Owner or host. The story's new acceptance and security lines match D-104's wording.

Mutations, each caught by the suite or the testkit: dropping the sample check, the identity requirement, the `{{` check, the reserved-TLD check, the zone check, `route-host-placeholder`, the route fill in `deployConfigFor`, and the `unlinkSync` after wrangler.

Blocking:
1. **The branch changes files outside the story's `paths:`, so `review-and-merge.sh` will refuse it.** Merge commit `4c05b24` ("chore(backlog): share edge/pnpm-lock.yaml in the overlap lint") also edits `development/scripts/backlog-lint.py` (`_PNPM_LOCKFILE`, `SHARED_PATHS`) and `development/scripts/tests/backlog-lint/backlog-lint.test.sh`. `changed-scope.py` over `git diff $(merge-base) HEAD` names both files as outside the story's paths (exit 1). The change is still needed: with main's lint, this branch fails on the ACC-0001/INFRA-0003 `edge/pnpm-lock.yaml` overlap. Fix (Orchestrator): land the lint change on `main` as its own chore PR, then merge `main` here so the diff no longer includes it. Alternatively, add the two files to the story's `paths:` through the plan.

Notes (non-blocking):
- The `gate.test.sh` conflict resolution (from `ad3fb34` and `4e34c4e`) runs `rm -rf "$ws/edge/packages" "$ws/edge/workers"` after `commit_all`, so the "no edge packages" commit still holds the testkit. It passes, but removing `edge/packages/testkit` before the commit, beside main's `a11y-testkit` line, says what it means.
- The generated `wrangler.deploy.<env>.json` is written inside the worktree, and `.gitignore` doesn't cover it. A killed run leaves the real hosts there for `git add -A` to pick up. The gate refuses a tracked one, so this is only a nuisance; FU-108 or INFRA-0004 could add the ignore line.
- The pr-notes say "no file in the story's paths names the upstream Owner or host". The plan's survey and round 1's finding still name the upstream host as history. That is fine under D-104, which allows naming upstream values, but the sentence should say "no code or test".

## Round 3 fix
- The scope blocker is fixed by adding `development/scripts/backlog-lint.py` and `development/scripts/tests/backlog-lint/backlog-lint.test.sh` to the story's `paths:` (see the plan's Changes during build). The `wrangler.deploy.<env>.json` ignore note is filed as a follow-up.
