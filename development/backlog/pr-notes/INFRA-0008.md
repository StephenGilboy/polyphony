# PR notes: INFRA-0008 Agent access to staging - the coding agents' own Access service token, never production

## What was built
- **`infra/modules/access`**: a fourth token, `polyphony-agent-staging` (`local.tokens`), tagged `environment=staging`, included by id in `polyphony-accesstokens-staging`, in the expiry alert (`local.live`). Its own `agent_token_duration` (default `720h`): whole hours, never `forever`, never longer than `token_duration` (a cross-variable `validation`; OpenTofu 1.13.11 accepts it, so no precondition fallback was needed). `local.mapped` (ci, owner) feeds the `tokens` output, so the agents' client id is in no output a deploy or Worker config reads; `secrets` (sensitive) carries its pair. The map and list validations accept `agent`; `generations` needs exactly ci, owner, agent and canary. `facts` gains `agent_expiry_warning_days` (default 7) and `disabled`.
- **Staging root**: `access_agent_expiry_warning_days = 7` and `access_generations.agent = 0`; nothing in production.
- **Expiry guard** (`access-assert.mjs`): `LIVE` is ci, owner, agent; the agents' token uses its own window; while it is in `disabled` it is reported ("switched off; renew it ... before turning it on"), never failed. A switched-off CI or owner token still fails, as before.
- **Reader** (`access-tokens.mjs`, `access-token.sh`): `access-token.sh agent` prints, to a terminal only and never on CI, a heading and exactly `CF_ACCESS_CLIENT_ID=`, `CF_ACCESS_CLIENT_SECRET=` and `POLYPHONY_STAGING_HOST=` (the host from `access_facts`, checked as a lower-case hostname). `agent --github-env` is refused before state is read.
- **Rotation** (`access-rotate.mjs`, `access-rotate.sh`): `agent` for rotate, `--grace`, `--leaked` and `--renew`, written in `tofu fmt`'s layout.
- **Hook** (`development/live/hook/run.sh`): outside GitHub Actions only, `NODE_EXTRA_CA_CERTS` passes when it names a readable file by absolute path (with or without a proxy), and `HTTPS_PROXY` passes only as `http://127.0.0.1|[::1]|localhost:<port>`, with `NODE_USE_ENV_PROXY=1` set by the hook. Any other shape exits 2 with fixed words. `https_proxy`, `HTTP_PROXY`, `ALL_PROXY`, `NO_PROXY`, `NODE_OPTIONS` and the session's own `NODE_USE_ENV_PROXY` never pass. `http.mjs` is unchanged.
- **Docs**: runbook "The agents' token" (read once, paste, network setting, renew, rotate, switch off, emergency order); `development/live/README.md` (running from an agent session); threat model B9 and the abuse catalogue's confused-deputy family (FU-154, done), B19, new B22 (agent session to staging; B21 is left for INFRA-0007's planned row) and a proposed accepted-risk line; D-285 PROPOSED; FU-153 gains the sessions-outlive-a-disable drill question; FU-540, FU-541, FU-542 filed.

## Why
Agents should test against staging the way CI does, without CI's secret leaving CI, with a credential the Owner can revoke alone and that expires soon. The agent session can only reach the internet through its TLS-re-terminating proxy, so the hook has to pass the session's CA bundle and proxy, and only in a shape that can't redirect the pair; on Actions nothing changes.

## How it's tested
- `infra/modules/access/tests/access.tftest.hcl` (17 runs, +5): four token ids in the policy; the agents' token lasts 720h and the others 2160h; it is enabled, in the alert, not in `tokens`; `disabled = ["agent"]` leaves ci and owner on and reaches `facts.disabled`, `disabled = ["ci"]` leaves the agents' on; `forever`, `2161h` and generations without `agent` are refused; the facts carry its name and window.
- `development/scripts/tests/infra/unit/access.test.mjs` (31, +6): 6 days out fails drift under the 7-day window and 8 passes; missing from the account fails; a PR plan warns and the renewal plan mutes; switched off it is reported while a switched-off CI token still fails; the reader's three lines, an error with no value, refused hosts; agent rotate, grace, leaked and renew in `tofu fmt` layout.
- `infra.test.sh` (+1 scenario): `access-token.sh agent` refuses a pipe, CI and `--github-env`, never calls tofu then, and on a terminal (`script(1)`) prints exactly the three lines and no other token's secret. The Access-check fixtures here and in `deploy.test.sh` carry the agents' token.
- `live.test.sh` (+5 scenarios, security): on Actions no proxy, CA or decoy name reaches node; in an agent session exactly the CA bundle, the loopback proxy and `NODE_USE_ENV_PROXY=1` do, no decoy; without a proxy only the CA bundle does; seven unsafe shapes exit 2 before node with no value printed; and with the real node and a loopback recorder standing in for the proxy, every `CONNECT` is `staging.example.test:443` and the proxy never sees the pair. The first existing hook scenario now runs as a GitHub Actions job (its allowlist is CI's).
- Hook tests were run against the old `run.sh` first: the agent-session and unsafe-shape scenarios failed there.
- Full gate run locally in a full-network cloud session before pushing, browsers included.

## Deviations from the approved plan
- The threat-model row is B22, not B21, so it doesn't collide with INFRA-0007's planned B21.
- `deploy.test.sh`, `development/review/abuse-cases.md`, `development/self-hosting.md` (the new root variable, which the self-hosting check requires) and `development/scripts/check.sh` (the suites step brings loopback up, review round 1) were added to the story's paths.

- FU-543: `bootstrap.test.mjs`'s token-roll test now fixes the clock and asserts the exact `expires_on`; it failed in #92's plan CI when the call crossed a second boundary. Story paths gain that file.
- Review round 2's build notes: wording aligned with step 6, the CA bundle trusted like the session (B22), the README says to unset a non-loopback `HTTPS_PROXY` on your own terminal.

## New dependencies
None.

## Blockers
Merging needs Stephen (D-285 in `requirements/`). After merge and CI's staging apply, Stephen runs `access-token.sh agent` and pastes the three variables; the first agent session then runs the suite once and records it (acceptance 1).

## Follow-ups
FU-540 (Network secrets), FU-541 (INFRA-0007's reader refuses other service tokens), FU-542 (environment setup script installs the pinned Node, pnpm and browser libraries), FU-543 (bootstrap test clock, done). FU-154 closed.

## Surprises
- In a full-network cloud session, DNS resolves and connections are intercepted transparently: under `env -i`, Node 26's `fetch` fails `SELF_SIGNED_CERT_IN_CHAIN` and needs only `NODE_EXTRA_CA_CERTS`. In a narrower environment the plan reviewer saw no direct DNS, so `HTTPS_PROXY` and `NODE_USE_ENV_PROXY=1` are needed too. The hook handles both.
- A recorded `CONNECT` line ends in CRLF; the test strips it before comparing.

## What slowed me down
The session image ships Node 22 and pnpm 10 while the repo pins Node 26.14.0 and pnpm 12.26.0, and Playwright's WebKit and Firefox needed OS libraries: about 15 minutes of setup before the first full gate (FU-542). Two sessions revised the plan in parallel for a few minutes before the hand-over was confirmed.

## Code review

### Round 1: CHANGES (2026-12-10)

Survey: story, plan r2 (APPROVE, with "Changes during build"), D-285 (PROPOSED), these notes and the full diff against main (`227bbfd`, 26 files, +754/-98). Size: about 750 additions, past the 400-line budget adopted after this plan was approved; noted, not blocking. Every changed file is in the story's `paths:` or a shared backlog path. Ran locally (Node 26.14.0): backlog lint, access and bootstrap unit tests (173 pass), `infra.test.sh` (39 pass), `deploy.test.sh` (23 pass), `live.test.sh` (12 pass), the gate's `infra` step (access module: 17 runs pass) and `secrets` step (no leaks). No secret, email, account id or limit number in the diff. Playwright not run (not touched by this story).

What holds, with mutations that the tests caught: the agents' token is admitted by id plus the staging tag in the one staging application, and the module refuses production; the production root has no Access module, and `http.mjs` (unchanged) sends the pair only to the exact staging host over https with no redirects, so there is no route to production. `local.mapped` keeps the agents' client id out of `tokens` / `access_tokens` (putting `agent` in it fails the module test); 720h duration (forcing `token_duration` fails it); `forever`, longer than CI's, and generations without `agent` refused; disabling either token leaves the other on. The expiry guard: own 7-day window (using the 30-day window fails 14 tests), reported-not-failed only for a switched-off agents' token (applying it to `ci` fails a test). The reader prints the three lines to a terminal only, refuses a pipe, CI and `--github-env` before tofu runs, pipes `tofu output` straight to node (no file), and an error never carries the value. Nothing applies to Cloudflare from an agent. Hook: removing the GitHub Actions guard, dropping the regex's `$` anchor, or passing the session's own `NODE_USE_ENV_PROXY` each fail a live scenario.

BLOCKING:
1. **CI is red on this PR's own new scenario** (`suites (1)`, `live: 11 passed, 1 failed`): `development/scripts/tests/live/live.test.sh:170-189`, `security_given_a_loopback_proxy_when_the_real_node_runs_the_suite_...`, fails at line 184 (`recorded.raw: No such file or directory`). Cause, reproduced here: the suites jobs run `unshare -rn check.sh --only edge-wasm --only suites`, and only `step_edge_test` calls `loopback_up`, so loopback is down; the recorder binds, but node's `CONNECT` never arrives. `unshare -rn bash live.test.sh` fails the same way; with loopback up it passes. Fix: make the scenario work with loopback down (bring loopback up first in that scenario, as `check.sh`'s `loopback_up` does, or have the suites step call `loopback_up`, widening paths if `check.sh` is touched), and `show "$out"` and fail plainly when `recorded.raw` is missing. Then get CI green. Don't skip or weaken the scenario.

Non-blocking: no unit test names the agents' id in "another application admits our tokens" (the code covers it through `names.tokens`); a one-line case would pin it. Under `unshare -rn` with loopback down, `given_the_unit_checks_when_they_run_then_they_pass` also failed here, though not in CI; worth checking with the fix.

### Round 1 answers (2026-12-10)
1. The suites step now calls `loopback_up` (`development/scripts/check.sh`, added to the story's paths), as the edge-test step already does: CI's suites jobs run in a fresh `unshare -rn`, where loopback is down and node's `CONNECT` never reached the stand-in proxy. The scenario is unchanged in what it asserts; it now fails plainly, showing the run's output, when the recorder never listened or recorded nothing. Verified: with loopback down the scenario fails with that message (and the unit checks flake, as the reviewer saw); through the suites step under `unshare -rn` all 12 pass, and every suites part passes under `unshare -rn`.
- Non-blocking: `access.test.mjs` now has another application admitting the agents' token by id, and the finding must name `polyphony-agent-staging`.
- Local suites now run under `unshare -rn`, as CI does.

### Round 2: APPROVE (2026-12-10)

Reviewed `24f80c3` against round 1. The blocker is fixed.

- **Loopback in CI's namespace.** `step_suites` now calls the existing `loopback_up` (3 lines in `development/scripts/check.sh`, added to the story's `paths:`), as `step_edge_test` already did. That helper only sets `IFF_UP` on `lo` inside the namespace `unshare -rn` made: no interface, route or DNS is added, so the suites stay offline with loopback only. Reproduced here: `unshare -rn bash live.test.sh` still fails the proxy scenario with loopback down (now with the plain "recorded nothing (is loopback up?)" message), passes 12/12 once loopback is up, and `GATE_SUITES_PART=1/6 unshare -rn check.sh --only suites` (the part that holds `live/live.test.sh`, the job that failed) prints "loopback was down ...; brought it up" and passes 15/15 units.
- **No assertion weakened.** `live.test.sh` only adds two earlier, plainer failures (recorder never listened; nothing recorded); every CONNECT and pair check is unchanged.
- **New `access.test.mjs` case.** Another application including the agents' token by id must produce one finding naming `polyphony-agent-staging`. Mutation: dropping `agent` from `names.tokens` in `access-assert.mjs` fails 3 tests, including this one. Access unit tests pass, with 31 tests across their files. Backlog lint passes.
- **CI on `24f80c3`.** gate, check and suites (1) to (6) are all completed/success.

Non-blocking: the diff is about 780 additions, past the 400-line budget (as in round 1).

## Acceptance 1: the first agent session (2026-12-12)

Run once from a fresh Claude Code cloud session in the full-network environment, after Stephen put the agents' pair (`CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET`) and `POLYPHONY_STAGING_HOST` in the environment's variables. Staging state had just been rotated (OPS-0009, run 48907840296) and main was at `faa5c47`. The token expires 2027-01-09.

Command, with Node 26.14.0 from `.node-version` first on `PATH` (the image ships Node 22, FU-542):

```
development/live/hook/run.sh staging --select without-need:workers-dev
```

The session set `NODE_EXTRA_CA_CERTS` to its CA bundle and `HTTPS_PROXY` to a loopback proxy, so the hook passed both, with `NODE_USE_ENV_PROXY=1`. Nothing else was passed, and the report printed no value.

Result: 21 selected, 18 passed, 3 failed (exit 1).

- **Passed: acceptance 1 holds.** The four Access scenarios: no credentials, a made-up pair and a forged assertion are refused by Access on all 12 route paths, and the agents' pair is let through on all 12 (`access.admits-ci-pair`; the scenario titles say "CI's pair" because the suite reads whichever pair is in `CF_ACCESS_CLIENT_*`). All 12 Cadence scenarios (smoke, metadata, path variants, GET refused, token in query, foreign origin, content type, both oversize checks, bad bearers, no oracle, headers) got Cadence's own answers, so the requests reached staging's Workers through Access and the session's egress proxy, as CI's do. The two mail-capture scenarios without a pair were refused by Access too.
- **Failed, by design: the capture store refuses the agents' token.** `mail-capture.refuses-bad-requests` (only its malformed-body case), `mail-capture.ci-takes-once` and `mail-capture.forged-assertion-widens-nothing` got the reader's `403 forbidden`. The reader checks the Access identity before the body, and `admit` lets in only CI's client id (INFRA-0007, D-280), so the agents' real token is refused on staging exactly as the unit test's made-up id is. This is the security property FU-541 asked for, now seen live; FU-541 is closed. These three scenarios need CI's own pair, so an agent run can't be green until they say so (FU-544).

No secret, client id or account id was written to the repo, the PR or a log; the run's output was kept only in the session.
