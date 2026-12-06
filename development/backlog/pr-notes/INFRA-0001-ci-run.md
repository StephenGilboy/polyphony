# PR notes: INFRA-0001 amendment, the route-precedence run from CI

Plan: `development/backlog/plans/INFRA-0001.md (section "Amendment: run the route-precedence check from CI")` (plan review round 2 APPROVE). Stacked on PR 3.

## What was built
- `run.sh HOST --yes`: the whole experiment as one idempotent run. Cleans up anything an earlier run left and waits until the host is empty; takes the "before" inventory; guards; runs layouts A prefix, A exact, B prefix, B exact and C prefix, each deployed with a nonce and checked only once every stand-in answers with it; repeats `check.sh` after 60 s for any section with a FAIL; tears down and waits for an empty host between layouts; takes the "after" inventory and compares. An exit trap tears everything down on any path. No section starts unless it and a teardown fit in the budget (50 min). The report goes to the log between fixed markers, to `.report/report.md` and to the job summary. `--backstop` only tears down and verifies.
- Exit status: 0 when every section was ready and every asserted case got an answer, whoever answered (a wrong owner is a recorded FAIL); non-zero when a section never became ready, an asserted case was unreachable in A or B, a step broke, the budget ran out, something was left, or the inventory changed.
- `lib/project.mjs`: the inventory printed as an allowlisted projection, because CI logs are public (D-06); the full inventories are compared on the runner and only projected differences (or "differs in unprinted fields: <section> (n)") are printed. `cf.mjs inventory` and `cf.mjs wait-empty` (built on the guard's new `presence()`, with other Workers masked).
- Each hello Worker echoes `SPIKE_DEPLOY` in `x-spike-deploy`; `deploy.sh --nonce` sets it with `wrangler deploy --var`.
- `teardown.sh` retries `--expect-none` every 15 s for up to 3 minutes; `cf.mjs teardown` reads before it deletes a Worker, so tearing down a clean host only reads.
- `.github/workflows/route-spike.yml`: push to `main` touching the spike (not `FINDING.md`) or the workflow; `route-spike` environment (Stephen's approval); no new actions; `pnpm install` in a step with no secrets; no package-manager cache; an `if: always()` backstop step.
- `bootstrap.sh` / `lib/bootstrap.mjs` / `lib/permissions.mjs`: Stephen's one-time setup. Creates the environment (Stephen required reviewer, admins can't bypass, `main` only), replaces the 7-day `polyphony-route-spike` token (zone and account only; Workers Admin preferred over legacy Workers Scripts Write; never user-details, membership, token or account-settings groups), stores the token and account id as environment secrets via stdin, then revokes the bootstrap token. `--remove` deletes the environment.
- Test hooks (`SPIKE_WRANGLER`, `SPIKE_TIME_SCALE`) are refused when `CI` or `GITHUB_ACTIONS` is `true`.
- `FINDING.md` runbook rewritten for the automated run; story task and paths amended.

## How it's tested
- `tests/run.test.sh` (59 checks) against a stateful fake Cloudflare API (`tests/stub/cloudflare.mjs`), a fake edge that routes by longest matching pattern, then Custom Domain, then origin (`tests/stub-edge/curl`), and a fake wrangler (`tests/stub-edge/wrangler`), all sharing one state file: dry run changes nothing; a documented edge passes every section and leaves nothing; a wrong owner is a FAIL with a second check and exit 0; a missing nonce, an unreachable host and a deploy failing part-way exit non-zero and leave nothing; leftovers from an aborted run are cleaned before the first inventory; a Custom Domain DNS record that lingers is waited out; a zero budget starts nothing; a host something else serves is refused with only reads; the backstop verifies; the wrangler hook is refused on CI before any API call; one unreachable asserted path fails A and B even with every stand-in live; a C origin that times out is recorded without failing the run or the teardown after it; a `check.sh` that breaks without its summary line, or dies part-way after a FAIL row, fails the run; the `SPIKE_CHECK` hook is refused on CI.
- `tests/project.test.sh` (32): IPv4, IPv6, CIDR, DNS comments, TXT and CNAME contents, private subdomains, other hosts' Custom Domains, foreign Worker names, rule literals and other hosts' Page Rules never print; what the finding needs does; diffs.
- `tests/bootstrap.test.sh` (20): permission-group selection.
- The existing suites still pass (check 28, guard 30, render 28). shellcheck 0.12.0 (`-x`, from the spike directory) is clean on every script. The workflow passes `main`'s `workflow-policy.mjs` and zizmor 1.33.1 at the gate's settings and with the auditor persona.
- Not tested here: the live run itself, and `lib/bootstrap.mjs`'s Cloudflare and GitHub calls (they need real credentials; the selection they depend on is tested).

## Deviations from the approved plan
- Round 2's two fix-while-building items: the budget check now asks whether a whole section plus a teardown (15 min) fit before starting, with a 50-minute budget and a 60-minute job timeout; the backstop is `run.sh --backstop` (`cf.mjs teardown all` and its check, no probes), not `teardown.sh --force`.
- Teardowns inside `run.sh` delete and verify through the API and wait for an empty host, without `teardown.sh`'s `--expect-none` probing (code review round 1: after layout C every probe may time out). `teardown.sh` keeps the probing for hand runs.
- `check.sh` is treated as broken (run fails) unless its output ends with its summary line; tests can point at a fake via `SPIKE_CHECK`, refused on CI like the other hooks.
- The per-section budget reserve is 20 minutes, not 15.
- Unreachable asserted cases fail the run only in layouts A and B (round 2 suggestion 4); in C they are recorded.
- `bootstrap.sh --remove` is GitHub-only unless a bootstrap token is present (round 2 suggestion 5); the bootstrap token is revoked only after every other step succeeded.
- `check.sh` is unchanged (the plan mentioned an optional nonce column; readiness already proves the nonce).
- `cf.mjs teardown` now reads a Worker before deleting it, so a teardown of a clean host makes no writes.
- The guard's refusal message still names foreign Workers (its tests pin that); in `run.sh` the empty-host wait, which masks them, runs first and stops the run before the guard could print one.

## New dependencies
None.

## Blockers
- Stephen: one Cloudflare token (Create Additional Tokens template + Zone > Zone > Read on `stephengilboy.com`) and `./bootstrap.sh --yes` with the GitHub CLI signed in, before PR 3 merges; then approve the `route-spike` run.
- PR 3 must bring in `main` before merging (see its notes).

## Follow-ups
- If INFRA-0004 ever adds repository-level `CLOUDFLARE_*` secrets, a run in an auto-created, unprotected `route-spike` environment (before the bootstrap, or after `--remove` while the workflow still exists) would receive them. Keep Cloudflare secrets environment-scoped (as D-47 says), and delete `route-spike.yml` in the follow-up PR.
- The guard's refusal message names foreign Workers in full; `run.sh` stops at the masked empty-host wait first, but a change between layouts could still print one. Masking it means changing the guard tests' expected text.
- `main`'s gate runs neither `infra/spikes/**` tests nor shellcheck on them, yet these scripts run in CI with a token for the production zone.
- INFRA-0004's credentials table uses the older Workers permission names; Cloudflare now has Workers roles (Admin to create or delete Workers).
- Repeated Custom Domain creation on the same hostname across reruns issues a new certificate each time; many reruns could meet certificate-authority limits. The final check doesn't look for a leftover certificate (needs an SSL read permission).

## Surprises
- GitHub refuses required reviewers on environments of a private repository except on Enterprise plans (HTTP 422 "billing plan"); Stephen's first bootstrap stopped there, before any Cloudflare change. `bootstrap.sh --no-reviewer` keeps `main`-only and environment secrets and makes the merge the approval; making the repository public restores the reviewer.
- Cloudflare removes a Custom Domain's DNS record a little after the domain, so a layout change straight after teardown trips the "not created by the spike" guard.
- A nonce proves which version of a Worker answered, not that the routes caught up: between route sets the Worker names stay the same, so a stale route still reaches the new version. The second check 60 s later is what separates lag from precedence.
- shellcheck reports a function used only by `trap` as never invoked when the script ends with a bare `exit 0`.
- Creating or deleting a Worker now needs the product-level Workers Admin role; Editor can only deploy existing Workers.

## Reviews
- Plan review: round 1 CHANGES (8 findings), round 2 APPROVE with two fix-while-building items (both done).
- Code review: round 1 CHANGES (a broken `check.sh` could pass; the unreachable rule was untested; teardowns probed a possibly dead origin after layout C), fixed in one commit; round 2 CHANGES (the summary-line part of the first fix was untested), fixed by a test whose mutant (the check removed) exits 0 where the test requires non-zero. Round 2's non-blocking notes also done: stale knobs unset in tests, `SPIKE_CHECK` refusal tested, token pagination capped, readiness wording.
