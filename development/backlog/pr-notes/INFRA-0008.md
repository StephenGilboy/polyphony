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
- `deploy.test.sh`, `development/review/abuse-cases.md` and `development/self-hosting.md` (the new root variable, which the self-hosting check requires) were added to the story's paths.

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
Pending.
