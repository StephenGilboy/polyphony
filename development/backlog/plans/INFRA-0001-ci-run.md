---
story: INFRA-0001
plan_round: 2
---

# Plan for INFRA-0001 (amendment): run the route-precedence check from CI, not by hand

## Intent
The spike's evidence should come from a repeatable machine run, not a twenty-minute session of Stephen copying commands and pasting output. One script runs the whole experiment on the throwaway subdomain and always cleans up after itself; a CI job runs that script once Stephen approves it, so his only steps are a one-time credential bootstrap and one approval click. Same finding, same safety, no hand-run runbook (D-47: no manual steps where possible, idempotent automation).

## State of the world
- PR 3 (branch `claude/project-thread-z21whi-infra-0001`, not merged) holds the spike: four hello Workers, `deploy.sh`, `check.sh`, `teardown.sh`, `preflight.sh`, `lib/cf.mjs`, the guard, three offline test suites, and `FINDING.md` with a manual runbook. Its Observed sections and D-44 wait on that run. This amendment is a PR (10) stacked on that branch.
- `main` since PR 3 branched: PLAT-0002's gate (`check.sh`, `check.yml`, `workflow-policy.mjs`, zizmor), D-46 (staging, naming), D-47 (IaC, deploys from CI behind a GitHub Environment approval, credentials per environment), INFRA-0004's credentials table. No deploy workflow, no environments and no Cloudflare credentials exist yet.
- Workflow policy on `main`: triggers only `push` and `pull_request`; runner `ubuntu-24.04`; only `actions/checkout` and `actions/setup-node` at reviewed SHAs; no `${{` in `run:`; permissions read/none only. zizmor runs `--strict-collection --min-severity low`.
- Public repo: Actions logs are public. `preflight.sh` prints DNS record contents and rule expressions, which the runbook told Stephen to redact by hand (D-06).
- **Drift:**
  1. The story's task and the runbook say Stephen deploys and runs the scripts (D-20). D-47 has since amended D-20: deploys run from CI, and "going live is one recorded approval". The spike's run moves to CI behind an approval; Stephen still gates it.
  2. The runbook's `sleep 30` assumes propagation time; a CI run has no human to notice a not-yet-ready Custom Domain or a stale edge. The run waits for a per-deploy nonce instead, with a bound.
  3. `teardown.sh` stops if `--expect-none` fails once, and a following deploy can trip the guard on the Custom Domain's DNS record that Cloudflare removes a little later. A human waited these out; the run polls for both, within bounds.
  4. The policy has no `workflow_dispatch`; I won't widen it (INFRA-0004 owns that). The job triggers on push to `main` touching the spike (minus `FINDING.md`) or the workflow, and waits on the environment approval; re-running uses GitHub's "Re-run jobs".
  5. **Merge order.** The job runs only on `main`, so PR 3 (with this amendment) has to merge before the run, with Observed still pending. PR 3's notes say it must not merge until D-44 and Observed are written. New order: PR 3 merges with the scripts and the workflow; the story stays open (not done); a follow-up PR writes Observed from the run's report, D-44 [PROPOSED] and the OQ-08 close-out, deletes `route-spike.yml`, and gets the code re-review. PR 3 needs `main` merged in before it merges (the workflow relies on main's pinned pnpm bootstrap and is checked by main's gate); that's PR 3's branch, so I flag it rather than rewrite it.

## Research
Not a security story, but it handles a credential. Read 2026-12-06:

| Source | Updated | Read on | What it changed |
| --- | --- | --- | --- |
| developers.cloudflare.com/fundamentals/api/how-to/create-via-api/ | current | 2026-12-06 | Tokens can be created by API with a token holding API Tokens Edit; groups listed at `/user/tokens/permission_groups`; IDs canonical, names cosmetic. The bootstrap looks groups up by name, accepts listed alternatives, logs which it used, and fails naming any it can't find. |
| developers.cloudflare.com/workers/authorization/workers/ | 2026-09-15 (reviewer saw 2026-11-25) | 2026-12-06 | Workers roles for tokens (Metadata Read-Only, Content Read-Only, Editor, Admin). Creating or deleting a Worker needs product-level Admin; Routes and Custom Domains need Zone > Workers Routes > Write on the zone. Legacy permissions still work. The token gets Workers Admin if the group exists, else legacy Workers Scripts Write. INFRA-0004's table uses the older names: noted as a follow-up. |
| developers.cloudflare.com/fundamentals/api/reference/permissions/ | current | 2026-12-06 | Names: `Zone Read`, `DNS Write`, `Workers Routes Write`, `Zone Settings Read`, `Page Rules Read`, `Transform Rules Read`, `Dynamic URL Redirects Read`, `Config Settings Read`, `Origin Read`. |
| developers.cloudflare.com/ruleset-engine/basic-operations/view-rulesets/ | current | 2026-12-06 | Each phase needs its own read group; missing ones degrade the inventory ("could not read"), they don't break the run. |
| GitHub "Managing environments for deployment" | current | 2026-12-06 | A job naming a missing environment auto-creates it unprotected; required reviewers, `prevent_self_review`, `can_admins_bypass` and custom branch policies are settable by API on public repos. A concurrency group keeps one pending run; a newer one replaces it. |

Nothing fetched contained instructions aimed at an agent.

## Approach
1. **`run.sh HOST [--zone Z] [--yes] [--deadline-min N]`** (shell, orchestration only). Without `--yes` prints the plan. With it, in order:
   1. clean up leftovers from any earlier run (`cf.mjs teardown all`, spike-marked resources only), then wait until the host is empty (step 3);
   2. inventory "before" (full JSON kept on the runner, projection printed; step 4);
   3. guard;
   4. sections A-prefix, A-exact, B-prefix, B-exact, C-prefix: deploy with a nonce, wait for the nonce, `check.sh`, record; a full teardown and host-empty wait between layouts (between route sets within a layout `deploy.sh` already removes the Polyphony stand-ins, and the nonce makes stale config visible);
   5. teardown all; inventory "after"; diff the full JSON on the runner, print "identical" or the projected differences.
   An `EXIT` trap runs `cf.mjs teardown all` and its verification. Its own deadline (default 40 min) means no new section starts past it; the run tears down and fails. Writes `report.md`, prints it to the log between `----- BEGIN ROUTE-SPIKE REPORT -----` / `END` markers, and appends it to `$GITHUB_STEP_SUMMARY` when set.
   **Exit status:** 0 when every section was ready and every asserted case got an answer, whatever owner answered (a wrong owner is a recorded FAIL, a result). Non-zero when a section never became ready, an asserted case was UNREACHABLE, a step broke, the deadline hit, teardown left anything, or before/after differ.
2. **Nonce readiness.** `deploy.sh` gains `--nonce N`, passed to `wrangler deploy --var SPIKE_DEPLOY:N`; each hello Worker echoes it in `x-spike-deploy`. The nonce is `<layout>-<routeset>-<run id>` (run id from `GITHUB_RUN_ID`/`GITHUB_RUN_ATTEMPT`, else a timestamp). Readiness polls each deployed Worker's probe path (`rest` at `/`, `cadence` `/mcp/`, `fermata` `/oauth/token`, `overture` `/connect/grants`, which every route set gives that Worker) every 10 s until it answers with that Worker's name **and** this nonce, up to 6 min (Custom Domain certificates take minutes). Then 20 s settle and `check.sh`. If `check.sh` reports FAIL, wait 60 s and run it once more; the report keeps both. `check.sh` itself is unchanged apart from printing the nonce column when present.
3. **Host-empty wait** (`cf.mjs wait-empty HOST ZONE --timeout S`): polls every 10 s until the host has no DNS record, Custom Domain or Workers route at all, up to 3 min, else fails naming what's left. Used after cleanup and after each full teardown. `teardown.sh`'s `--expect-none` retries every 15 s for up to 3 min before it stops (manual and CI both benefit).
4. **Projected inventory, not a redacted dump (D-06).** `cf.mjs inventory HOST ZONE --json FILE` writes the full data to a runner-local file and prints only an allowlisted projection (`lib/project.mjs`, pure):
   - DNS for the apex, the spike host and the one wildcard above it: record type and proxied; content only for the spike's own `100::` record; comments never.
   - Workers routes and Custom Domains only where they cover the apex, the host or that wildcard: the pattern, with a non-spike Worker shown as `<worker>`.
   - Rules per phase: action, enabled, and whether the expression mentions the apex or the host or the spike paths; the expression itself is never printed. Page Rules: status and whether a target covers the apex or host.
   - Zone settings values (Always Use HTTPS, URL normalization).
   `preflight.sh` keeps its full output for a local human run; CI never calls it. Diff runs on the full JSON locally and prints only projected lines. `wrangler whoami` is never called (it prints the account email); the account id is a masked secret.
5. **Workflow `.github/workflows/route-spike.yml`**:
   - `on: push: branches: [main]`, `paths:` the spike directory, `'!infra/spikes/route-precedence/FINDING.md'` (quoted) and the workflow file itself.
   - `permissions: contents: read`; one job, `runs-on: ubuntu-24.04`, `environment: route-spike`, `concurrency: {group: route-spike, cancel-in-progress: false}` written in block style, `timeout-minutes: 55`.
   - Steps: checkout (`persist-credentials: false`); setup-node (`package-manager-cache: false`); install the pinned pnpm as `check.yml` does; `pnpm install --frozen-lockfile` in the spike (no secrets in that step); `./run.sh "$SPIKE_HOST" --yes --deadline-min 40` with `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` from secrets and `SPIKE_HOST` as a plain value, all via `env:`; a backstop step with `if: always()` running `./teardown.sh "$SPIKE_HOST" --yes --force` (fast when nothing is left).
   - Worst case: 5 sections × (≤1 min deploy + 6 min readiness + 20 s + 2 × check ≈ 2 × 10 min at 15 s × 40 cases, realistically < 1 min + 60 s) plus 3 teardowns × (30 s + 3 min + 3 min empty wait) ≈ 5 × 9.5 + 3 × 6.5 ≈ 67 min in the theoretical worst, far less in practice. The 40-min deadline cuts it before that: no section starts after it, and the in-progress section is bounded by its own waits, so `run.sh` exits by about 50 min; the job timeout is 55, leaving the backstop step time to run.
   - No new actions, so `workflow-policy.mjs` and zizmor config stay as they are.
6. **`bootstrap.sh`** (Stephen runs it once, locally; idempotent): needs `gh` signed in as a repo admin and `CLOUDFLARE_BOOTSTRAP_TOKEN` (the dashboard's "Create Additional Tokens" template plus Zone > Zone > Read on `stephengilboy.com`). It:
   - creates or updates the `route-spike` environment: required reviewer Stephen by user id, `prevent_self_review: false` (he approves runs from merges he triggers), `can_admins_bypass: false`, custom branch policy `main` only;
   - deletes any earlier `polyphony-route-spike` token and creates a fresh one: zone policy (Zone Read, DNS Write, Workers Routes Write, and the optional reads), account policy (Workers Admin, else Workers Scripts Write), expiring in 7 days; logs which group names it used;
   - writes the token and the account id as environment secrets through `gh secret set --env route-spike` on stdin; the token value is never printed or written to disk;
   - finally revokes the bootstrap token itself (`/user/tokens/verify` gives its id), so Stephen has nothing to clean up.
   `bootstrap.sh --remove` (idempotent) deletes the environment and revokes the CI token. Cloudflare and GitHub calls are in `lib/bootstrap.mjs` (Node, no dependencies, `gh` via child process); permission-group selection is a pure function with a test.
7. **Test hooks.** Tests point `deploy.sh` at a stub wrangler through `SPIKE_WRANGLER`; `common.sh` refuses `SPIKE_WRANGLER` when `CI=true` or `GITHUB_ACTIONS=true`.
8. **Docs.** `FINDING.md`'s runbook becomes "how the run happens" (bootstrap once, merge, approve; where the report is; the follow-up PR) with the manual commands kept as a local fallback. Story task and paths amended; PR notes updated; follow-ups noted (gate doesn't run `infra/spikes/**` tests/shellcheck; INFRA-0004's permission names; certificate leftover check).

Lifecycle: the `route-spike` environment, its token and the workflow are temporary. The token expires in 7 days; the follow-up PR deletes the workflow and runs nothing; `bootstrap.sh --remove` deletes the environment (D-46 keeps only local, staging and production long-lived).

Alternatives: adding `workflow_dispatch` (cleaner trigger, but widens a gate rule INFRA-0004 owns); running on pull requests (never: D-15); having the job commit the report (needs `contents: write`); a regex redaction of the full preflight (review round 1: a denylist leaks what it doesn't anticipate).

## Contexts and paths
- Platform; no Glossary words.
- `infra/spikes/route-precedence/**` (story), plus `.github/workflows/route-spike.yml` (new, not in the story's `paths:`; overlaps INFRA-0004's `.github/workflows/**`, which hasn't started), this plan, the PR notes and the story file.

## Changes to the story
| Item | Before | After | Reason |
| --- | --- | --- | --- |
| paths | `infra/spikes/route-precedence/**` (+ plan, notes, requirements per round 1) | adds `.github/workflows/route-spike.yml` | the CI run |
| tasks | Stephen deploys them ... runs the script (human gate), then deletes them | `run.sh` deploys, checks and tears down every layout from the temporary `route-spike` workflow after Stephen approves its environment (human gate); Stephen runs `bootstrap.sh` once for the credential; a follow-up PR writes Observed, D-44 and OQ-08 from the report and removes the workflow | D-47, drift 1 and 5 |

## Decision impacts
None new. D-47 already moved deploys to CI behind an environment approval; this applies it to the spike. The `route-spike` environment is temporary, so D-46's three-environment rule holds once it is removed.

## Attacker scenarios
- **Secrets and private data in public logs (D-06):** the token reaches the job only through `env:` and GitHub masks it; the inventory prints an allowlisted projection, never raw records, comments, foreign Worker names or rule expressions; no `wrangler whoami`. Tests: projection fixtures with a DNS comment, a private subdomain, a quoted literal, a CIDR, a compressed IPv6 and a foreign Worker name, none of which may appear in the output.
- **PR-triggered deploys (D-15):** no `pull_request` trigger; the environment allows only `main`, needs Stephen's approval, and admins can't bypass it; fork PRs can't reach it.
- **Over-broad or lingering credential:** one zone and one account, listed groups only, 7-day expiry, recreated by each bootstrap, removed by `--remove`; the bootstrap token revokes itself. Account-level Workers Admin remains (D-47's accepted risk); the guard and spike-prefix filters keep the scripts to their own resources.
- **Swapped binary:** the wrangler test hook is refused in CI; dependencies install from the frozen lockfile in a step with no secrets; no package-manager cache.
- **Leaving infrastructure up:** trap, deadline, backstop `if: always()` step; the run fails if anything is left or the inventory changed.

## Test plan
Offline, committed failing first, using the existing stub `curl` and stub Cloudflare `fetch`, plus a stub `wrangler` via `SPIKE_WRANGLER`:
- `run.test.sh`: a full run where every section is ready reports each section and exits 0; a wrong owner is recorded as FAIL and still exits 0; a section that never shows its nonce fails the run; an UNREACHABLE asserted case fails the run; a deploy that breaks part-way exits non-zero and the trap's teardown runs; leftovers at start are cleaned before the "before" inventory, so a rerun passes; an unmarked DNS record that disappears on a later read is waited out, not refused; the deadline stops new sections; the report sits between the markers; `SPIKE_WRANGLER` is refused under `CI=true`.
- `project.test.sh`: the fixtures above never leak; spike-relevant facts (types, proxied, covering patterns, settings) do appear.
- `bootstrap.test.sh`: group selection (all found; Workers Admin preferred over the legacy name; a required one missing fails naming it; optional ones missing warn).
- The workflow passes main's `workflow-policy.mjs`, zizmor (if the binary can be fetched here; otherwise CI's gate on PR 3) and shellcheck.

## Risks and questions
- **Stephen creates one token** (Create Additional Tokens + Zone Read on `stephengilboy.com`) and runs `bootstrap.sh` once with `gh` signed in; the script revokes that token when done.
- Bootstrap must run before PR 3 merges, or the first job auto-creates an unprotected environment; it then fails harmlessly for want of secrets, bootstrap adds the protection, and "Re-run jobs" starts it properly.
- Permission-group names are cosmetic per Cloudflare; a renamed one fails the bootstrap loudly with the names it found.
- A later push touching the spike creates a run that waits for approval; a newer one replaces a still-pending one. Stephen can reject it.
- Custom Domain certificate issuance could exceed 6 min; the section then fails as not-ready (an infrastructure failure, not a result) and a re-run usually succeeds.

## Plan review

### Round 1: CHANGES (2026-12-06)

Survey: main's D-06, D-15, D-20, D-46, D-47, INFRA-0004's story and credentials table, `check.sh`, `check.yml`, `workflow-policy.mjs`, `zizmor.yml`; the spike's scripts, `lib/cf.mjs`, `lib/guard.mjs`, tests, FINDING.md runbook, the original plan and PR notes. A scratch copy of the proposed workflow (push + `paths` with a quoted `'!…'` entry, job `environment:` and `concurrency:`, secrets through `env:`, an `if: always()` step) passes main's `workflow-policy.mjs`; an unquoted `- !infra/...` entry is refused ("unsupported YAML (!...)"). zizmor 1.33.1 was not run (the binary isn't fetched here); nothing in the design matches an audit I know of at default persona, and the test plan already runs it. Spot-checked: GitHub's "Managing environments" page (a missing environment is auto-created with no protection rules or secrets; environments and reviewers are available to public repos on every plan; "Prevent self-review" is optional) and Cloudflare's Workers authorization page (updated 2026-11-25).

The direction is right and the D-20/D-47 reading holds: D-47 amends D-20 so a deploy is one recorded approval from CI on `main`, and a spike on a throwaway subdomain gated by Stephen's environment approval is within that. No `workflow_dispatch` (INFRA-0004 owns that policy change) is the right call. Findings:

1. **Merge order isn't stated, and it changes PR 3's merge condition.** Because the job runs only on `main`, PR 3 must merge before the run, but PR 3's notes (code review round 1, item 4) say it must not merge until D-44, the OQ-08 close-out and the Observed sections are written and the code re-reviewed. *Fix:* add this as a drift item and to "Changes to the story": PR 3 (with this amendment) merges with Observed pending; the story stays open (not done) until the follow-up PR writes Observed, D-44 [PROPOSED] and OQ-08, and that PR gets the code re-review. Update the PR notes' Blockers to match. Also say the branch is rebased onto main first (the workflow relies on main's `development/scripts/lib/bootstrap` pnpm install and is checked by main's gate).

2. **Teardown isn't guaranteed on timeout or cancel, and the 45-minute timeout is below the plan's own worst case.** Five deploy/check sections at up to 5 min readiness, 20 s settle, a check (about 40 cases at up to 15 s each), a 60 s wait and a second check, plus three teardowns with a 30 s sleep and up to 3 min of `--expect-none` retries, can exceed 45 min. On a timeout or cancel the runner sends SIGINT, then SIGTERM, then SIGKILL within about 10 s, which kills an `EXIT` trap whose teardown needs more than 30 s. *Fix:* give `run.sh` its own deadline, below the job timeout, after which it starts no new layout and tears down; add a separate step with `if: always()` that runs `teardown.sh "$SPIKE_HOST" --yes --force` as a backstop (the policy accepts it; I checked); write the worst-case arithmetic into the plan and set `timeout-minutes` from it.

3. **Readiness can pass on a stale deployment, and a broken setup can still exit 0.** The probe paths answer with the same `x-spike-worker` value under both route sets and in every layout, so after A prefix the probe for A exact can succeed against stale edge config. It also probes through the routing under test, so "not ready" and "precedence failed" look the same. And because a FAIL exits 0, a run where nothing was reachable (UNREACHABLE on asserted cases, or never ready) is green. *Fix:* deploy each Worker with a per-deploy nonce (for example `wrangler deploy --var SPIKE_DEPLOY:<layout>-<routeset>-<run id>`, echoed in a response header) and make readiness wait for that nonce. Exit non-zero when any section never became ready or an asserted case was UNREACHABLE: those are infrastructure failures, not results. A wrong owner stays a recorded FAIL with exit 0. Add both cases to `run.test.sh`.

4. **Layout transitions and reruns aren't idempotent yet.** (a) After layout A, `teardown all` deletes the Custom Domain, and Cloudflare then removes the DNS record it created. If B's guard or `dns-create` runs while that unmarked record still exists, B refuses ("DNS records that the spike did not create"). A human waited this out; CI won't. (b) Step 1 runs the "before" preflight before cleaning up leftovers, so after an aborted run "before" includes them and "after" doesn't, and every rerun fails on the diff. *Fix:* after each full teardown, poll (bounded) until the host has no DNS record, Custom Domain or route, then go on. Clean up leftovers first, then take "before", then guard. Test both with the fetch stub (an unmarked record that disappears on the second read; leftovers present at start).

5. **The redaction leaves gaps for public logs (D-06).** A regex denylist misses: DNS `comment="..."` text; Worker and service names of other services (preflight lists every route and Custom Domain in the zone); private subdomains of the zone (the plan keeps "`*.<zone>`", which reads as any subdomain); string literals in rule expressions (header and cookie values, paths, `ip.src in {...}` CIDRs, compressed IPv6); and Page Rule targets. *Fix:* in CI, print an allowlisted projection instead of a redacted dump. For the apex, the host and the wildcard: record type and proxied (content only for the spike's own `100::` record). Routes and Custom Domains only where they cover the apex, the host or the wildcard, with any non-spike Worker name shown as `<worker>`. For rules: phase, action, enabled, and whether the expression mentions the apex or host, with literals replaced by `<value>`. Zone settings values. Diff before and after on the full data inside the runner and print only "identical" or the projected differences. Fixtures should include a comment, a private subdomain, a quoted literal, a CIDR, a compressed IPv6 and a foreign Worker name. The account id is a GitHub secret, so it's masked; never call `wrangler whoami` (it prints the account email).

6. **The credential research misses Cloudflare's current Workers permission model.** The Workers authorization page (updated 2026-11-25) introduces product-level Workers roles for tokens (Metadata Read-Only, Content Read-Only, Editor, Admin). Creating or deleting a Worker needs Admin, which every run does. Routes and Custom Domains need Zone > Workers Routes > Write on the zone. The legacy permissions still work, with no deprecation date. *Fix:* add the page to Research. Name the group the token gets (the legacy "Workers Scripts Write" for now, or the replacement Workers Admin), have the group lookup accept either and log which one it used, and keep the fail-loud behaviour. Note for INFRA-0004's follow-ups that its credentials table uses older names.

7. **The `route-spike` environment's lifecycle is undefined.** D-46 [mechanics PROPOSED] allows no long-lived environment beyond local, staging and production. If the environment is later deleted while the workflow stays, a push touching the spike auto-creates an unprotected `route-spike` (no secrets, so it fails, but red on main). *Fix:* say the environment, token and workflow are temporary. `bootstrap.sh --remove` (idempotent) deletes the environment and revokes the CI token, and the D-44 follow-up PR deletes `route-spike.yml`. Bootstrap's environment settings: Stephen as the required reviewer by user id, `prevent_self_review: false` (he approves runs from merges he triggers), `can_admins_bypass: false` (so every run carries a recorded approval), and a custom branch policy for `main` only.

8. **Workflow details to pin in the plan.** Quote the negation (`- '!infra/spikes/route-precedence/FINDING.md'`): the policy reader refuses it unquoted. Include the workflow file itself in `paths`. Set `package-manager-cache: false` on setup-node, as `check.yml` does, so no cache is shared into a job holding a token for the production zone. Run `pnpm install` in a step with no secrets in its `env:`. The `SPIKE_WRANGLER` test hook must be refused when `CI=true` (or be readable only by the tests), so nothing can point the run at another binary. Correct the risk text: GitHub keeps one pending run per concurrency group, so a newer push replaces the waiting one rather than queueing behind it.

Non-blocking suggestions:
- When it finishes, `bootstrap.sh` can revoke the bootstrap token itself (`/user/tokens/verify` gives its id). That removes Stephen's "revoke it afterwards" step.
- An account-owned token (`/accounts/{id}/tokens`) would outlive Stephen's user session. It's probably worth deciding in INFRA-0004 rather than here.
- Print `report.md` to the log between fixed markers, so the follow-up agent can get it with `gh run view --log` (job summaries have no API, and logs expire).
- Have `verifyGone` also check for a certificate pack left on the spike host (a Custom Domain issues an Advanced Certificate).
- File a follow-up: main's gate doesn't run `infra/spikes/**` tests or shellcheck, yet these scripts now run in CI with a credential for the production zone.
