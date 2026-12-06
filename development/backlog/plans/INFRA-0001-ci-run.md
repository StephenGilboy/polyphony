---
story: INFRA-0001
plan_round: 1
---

# Plan for INFRA-0001 (amendment): run the route-precedence check from CI, not by hand

## Intent
The spike's evidence should come from a repeatable machine run, not a twenty-minute session of Stephen copying commands and pasting output. One script runs the whole experiment on the throwaway subdomain and always cleans up after itself; a CI job runs that script once Stephen approves it, so his only steps are a one-time credential bootstrap and one approval click. Same finding, same safety, no hand-run runbook (D-47: no manual steps where possible, idempotent automation).

## State of the world
- PR 3 (branch `claude/project-thread-z21whi-infra-0001`, not merged) holds the spike: four hello Workers, `deploy.sh`, `check.sh`, `teardown.sh`, `preflight.sh`, `lib/cf.mjs`, the guard, three offline test suites, and `FINDING.md` with a manual runbook. Its Observed sections and D-44 wait on that run. This amendment is a PR stacked on that branch.
- `main` since PR 3 branched: PLAT-0002's gate (`check.sh`, `check.yml`, `workflow-policy.mjs`, zizmor), D-46 (staging, naming), D-47 (IaC, deploys from CI behind a GitHub Environment approval, credentials per environment), INFRA-0004's credentials table. No deploy workflow, no environments and no Cloudflare credentials exist yet.
- Workflow policy on `main`: triggers only `push` and `pull_request`; runner `ubuntu-24.04`; only `actions/checkout` and `actions/setup-node` at reviewed SHAs; no `${{` in `run:`; permissions read/none only. zizmor runs `--strict-collection --min-severity low`.
- Public repo: Actions logs are public. `preflight.sh` prints DNS record contents and rule expressions, which the runbook told Stephen to redact by hand (D-06).
- **Drift:**
  1. The story's task and the runbook say Stephen deploys and runs the scripts (D-20). D-47 has since amended D-20: deploys run from CI, and "going live is one recorded approval". The spike's run moves to CI behind an approval; Stephen still gates it.
  2. The runbook's `sleep 30` assumes propagation time; a CI run has no human to notice a not-yet-ready Custom Domain. The run waits on observed readiness instead, with a bound.
  3. `teardown.sh` stops if `--expect-none` fails once; in CI a slow edge would leave `rest` deployed. It retries within a bound before stopping, and the run's exit trap always finishes a full teardown.
  4. The policy has no `workflow_dispatch`; I won't widen it (that belongs to INFRA-0004). The job triggers on push to `main` touching the spike (minus `FINDING.md` and notes) and waits on the environment approval; re-running uses GitHub's "Re-run jobs".

## Research
Not a security story, but it handles a credential. Read 2026-12-06:

| Source | Updated | Read on | What it changed |
| --- | --- | --- | --- |
| developers.cloudflare.com/fundamentals/api/how-to/create-via-api/ | current | 2026-12-06 | Tokens can be created by API with a token holding API Tokens Edit; permission groups listed at `/user/tokens/permission_groups`; IDs are canonical, names cosmetic. The bootstrap looks groups up by name and fails naming any it can't find, rather than hard-coding IDs. |
| developers.cloudflare.com/fundamentals/api/reference/permissions/ | current | 2026-12-06 | Names for the groups below (`Zone Read`, `DNS Write`, `Workers Routes Write`, `Workers Scripts Write`, `Zone Settings Read`, `Page Rules Read`, `Transform Rules Read`, `Dynamic URL Redirects Read`, `Config Settings Read`, `Origin Read`). |
| developers.cloudflare.com/ruleset-engine/basic-operations/view-rulesets/ | current | 2026-12-06 | Each phase entry point needs its own read group; missing ones degrade the inventory, they don't break the run (preflight already prints "could not read"). |
| GitHub Environments docs (required reviewers, deployment branch policies, environment secrets) | current | 2026-12-06 | A job referencing a missing environment auto-creates it unprotected, so the bootstrap must run before the workflow lands; harmless meanwhile because the job has no secrets then and fails at its first credential check. |

Nothing fetched contained instructions aimed at an agent.

## Approach
1. **`run.sh HOST [--zone Z] [--yes]`** (shell, orchestration only). Without `--yes` prints the plan. With it, in order: preflight (redacted) to `before`; clean up any leftovers from an earlier run (`cf.mjs teardown all`, which touches only spike-marked resources); guard; for each layout A, B, C and each route set where it applies (A and B: prefix, exact; C: prefix): deploy, wait for readiness, `check.sh`, and record the result; teardown between layouts; preflight again to `after`; diff. An `EXIT` trap always runs `cf.mjs teardown all` and its verification. Writes `report.md` (and `$GITHUB_STEP_SUMMARY` when set). Exit 0 when the experiment completed, whatever PASS/FAIL it observed (a FAIL is a result); non-zero when a step broke, the teardown left anything, or before/after differ. Layout C always runs (cheap, and it settles the "real origin" question without depending on what the apex is today).
2. **Readiness, not sleep** (`lib/ready.sh`, a function run.sh calls): after a deploy, poll each deployed Worker's own canonical probe (`rest` at `/`, `cadence` at `/mcp/`, `fermata` at `/oauth/token`, `overture` at `/connect/grants`; paths every route set gives that Worker) until it answers with its `x-spike-worker` header, every 10 s, up to 5 min (Custom Domain certificates take minutes). Then a fixed 20 s settle and `check.sh`. If not ready by the bound, run `check.sh` anyway and mark the section "not ready after 300 s". If `check.sh` FAILs, wait 60 s and run it once more; the report keeps both runs, so propagation lag and real precedence are told apart.
3. **`teardown.sh`**: the `--expect-none` step retries every 15 s for up to 3 minutes before it stops (manual and CI benefit). Nothing else changes.
4. **Redaction** (`lib/redact.mjs`, pure): `preflight --redact` replaces IPv4/IPv6 literals with `<ip>`, any hostname other than the zone, the spike host and `*.<zone>` with `<host>`, and TXT contents with `<redacted>`; Cloudflare field names (`http.`, `ip.`, `cf.`, `ssl`, `raw.`) are kept so rule expressions stay readable. CI always passes `--redact`; the unredacted text never leaves the runner. Tested offline against fixtures.
5. **Workflow `.github/workflows/route-spike.yml`**: on push to `main` with `paths` = the spike directory minus `FINDING.md`; `permissions: contents: read`; one job, `environment: route-spike`, `concurrency: route-spike` (no cancel), timeout 45 min; checkout (no persisted credentials), setup-node, pinned pnpm the same way `check.yml` does, `pnpm install --frozen-lockfile` in the spike, then `./run.sh "$SPIKE_HOST" --yes` with `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from the environment's secrets via `env:` and the host as a plain env value. No new actions, so `workflow-policy.mjs` and zizmor config stay as they are.
6. **`bootstrap.sh`** (Stephen runs it once, locally; idempotent): needs `gh` signed in as a repo admin and `CLOUDFLARE_BOOTSTRAP_TOKEN` (the dashboard's "Create Additional Tokens" template, plus Zone Read on the zone so it can find the account and zone ids). It: creates or updates the `route-spike` environment with Stephen as required reviewer and `main` as the only deployment branch; deletes any earlier `polyphony-route-spike` token and creates a fresh one limited to the zone and account, with the permissions above, expiring in 7 days; writes it and the account id to the environment's secrets through `gh secret set` on stdin. The token value is never printed or written to disk. The Cloudflare and GitHub calls are in `lib/bootstrap.mjs` (Node, no dependencies); the permission-group selection is a pure function with a test.
7. **Docs**: `FINDING.md`'s runbook becomes "how the run happens" (bootstrap once, merge, approve; where to read the report) with the manual commands kept as a fallback. Story task and paths amended; PR notes updated.

Alternatives: adding `workflow_dispatch` to the policy (cleaner trigger, but widens a gate rule that INFRA-0004 owns); running on pull requests (never: D-15, no secrets in PR workflows); having the job commit the report (needs `contents: write`, which the policy forbids). The report lands in the job summary and log; an agent copies it into `FINDING.md` in the follow-up PR that writes D-44.

## Contexts and paths
- Platform; no Glossary words.
- `infra/spikes/route-precedence/**` (story), plus `.github/workflows/route-spike.yml` (new, not in the story's `paths:`; overlaps INFRA-0004's `.github/workflows/**`, which hasn't started), this plan, the PR notes and the story file.

## Changes to the story
| Item | Before | After | Reason |
| --- | --- | --- | --- |
| paths | `infra/spikes/route-precedence/**` (+ plan, notes, requirements per round 1) | adds `.github/workflows/route-spike.yml` | the CI run |
| tasks | Stephen deploys them ... runs the script (human gate), then deletes them | `run.sh` deploys, checks and tears down every layout from the `route-spike` workflow after Stephen approves its environment (human gate); Stephen runs `bootstrap.sh` once for the credential | D-47, drift 1 |

## Decision impacts
None new. D-47 already moved deploys to CI behind an environment approval; this applies it to the spike. If the plan reviewer reads D-20's "Stephen does or approves" as needing an explicit line for non-production spikes, that's a one-line PROPOSED note, not a change of intent.

## Attacker scenarios
- **Secrets in public logs (D-06):** the token only reaches the job through `env:`; GitHub masks it; nothing echoes env; preflight is redacted before printing; wrangler output carries no token. Test: a redaction fixture with IPs, a private hostname, a TXT value and a rule expression.
- **PR-triggered spend or takeover (D-15):** the workflow has no `pull_request` trigger; the environment allows only `main` and needs Stephen's approval; fork PRs can't reach it.
- **Over-broad credential:** the token is limited to one zone and one account, the listed groups only, 7-day expiry, recreated (not reused) by each bootstrap. Account-wide Workers Scripts Write remains (D-47's accepted risk); the guard and spike-prefix filters keep the scripts to their own resources.
- **Leaving infrastructure up:** the `EXIT` trap tears down on every path; the run fails if anything is left or the before/after inventory differs.

## Test plan
Offline, before the code: `run.test.sh` with the existing stubs (stub `curl`, stub Cloudflare `fetch`) and a stub `wrangler` on `PATH` via `SPIKE_WRANGLER`: a full run reports every layout and exits 0; a check FAIL is recorded and still exits 0; a deploy that breaks part-way exits non-zero and the trap's teardown still runs; leftovers make it fail. `redact.test.sh` for the redaction fixture. `bootstrap.test.sh` for permission-group selection (all found; a required one missing fails naming it; optional ones missing warn). The workflow passes `workflow-policy.mjs`, zizmor and actionlint from `main`'s gate. shellcheck clean.

## Risks and questions
- **Stephen must create one token** (Create Additional Tokens + Zone Read on `stephengilboy.com`) and run `bootstrap.sh` once with `gh` signed in. That is the only credential, and it can be revoked right after.
- The bootstrap must run before PR 3 merges, or the first job auto-creates an unprotected environment; it then fails harmlessly for want of secrets, and bootstrap adds the protection. Re-run after bootstrap.
- Permission-group names are cosmetic per Cloudflare; a renamed one fails the bootstrap loudly with the list of names found.
- Each later push touching the spike (other than `FINDING.md`) queues another run that waits for approval; Stephen can reject it.

## Plan review
<!-- The Plan reviewer writes here. -->
