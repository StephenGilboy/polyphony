---
story: INFRA-0008
plan_round: 2
---

# Plan for INFRA-0008: Agent access to staging - the coding agents' own Access service token, never production

Branch: `claude/project-thread-z21whi-agent-access-plan` (this session can push only `claude/` branches; the story's `branch:` is `story/INFRA-0008-agent-access`). The story itself lands first in PR #91 (backlog only); this PR merges after it.

## Intent
Coding agents (Claude Code cloud sessions) should be able to read staging the way CI does, for example run the live check suite, with a service token of their own that the Owner pastes once into the agents' cloud environment settings. It must be separate from CI's (either revoked alone), short-lived, admitted by Access on staging only, and give nothing beyond what Access admits: no Owner identity, no Fermata Grant, no Cloudflare, GitHub or deploy power, never production.

## State of the world
- **Access today** (`infra/modules/access`, INFRA-0005): one application over the whole staging host; a Service Auth (`non_identity`) policy that includes the `ci`, `owner` and `canary` tokens *by id* and requires the tag `environment=staging`; tokens last `token_duration` (2160h), `forever` refused; renewal is a replace through `access_generations`, rotation keeps the client id through `access_secret_versions` with an optional grace, `access_disabled_tokens` switches a token off; an expiry alert for `ci` and `owner`; the drift check fails 30 days (`access_expiry_warning_days`) before `ci` or `owner` expires. The token list is hard-coded in the module (`local.tokens`, `local.live`, four validations), `access-tokens.mjs` (`TOKENS`), `access-rotate.mjs` and `access-assert.mjs` (`LIVE`).
- **Readers:** `access-token.sh ci --github-env` (Actions only, masked, `CF_ACCESS_CLIENT_ID`/`CF_ACCESS_CLIENT_SECRET` into `$GITHUB_ENV`, D-150); `access-token.sh <ci|owner|canary>` prints header lines to a terminal only, never on CI. The Owner holds staging's read-only state credential and passphrase from the bootstrap (FU-151), so he can already run it.
- **The live suite** (OPS-0003, `development/live/`): `lib/main.mjs` reads `POLYPHONY_STAGING_HOST`, `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET` (and others only the deploy jobs set); `lib/http.mjs` sends the pair only with `withAccess`, only over https, only to the exact staging host with no userinfo or port, never on redirects; `report.mjs` redacts the pair; `hook/run.sh` starts node under `env -i` with an allowlist that includes exactly those names. Nothing in the hook or suite requires CI, but the hook as written can't reach staging from an agent session: see drift 4.
- **What a service token reaches behind Access:** Cadence verifies the Access JWT (FU-152) and hands the identity to its `TokenAuthority`; staging's `access_authority` refuses every request (401) until CAD-0010, which is parked (Stephen chose "Wait for Fermata", 2026-12-09). CAD-0010 would map client ids from the root's `access_tokens` output. INFRA-0007's capture reader (plan #89) admits CI's client id only.
- **Agents' identity:** Stephen keeps agents on his own GitHub login (D-172's accepted-risk fallback, 2026-12-09). Agents never touch Cloudflare, never apply, never deploy (D-20, runbooks README).
- **Follow-ups:** FU-153 (does rotation renew `expires_at`; leak drill), FU-154 (threat-model lines due on the next change to it), FU-156 (gitleaks `cfast_` rule), FU-157 (OPS-0007 reuses `access-rotate.sh`), FU-460 (live token half).
- **Drift:**
  1. The assignment said rotation "via bootstrap --rotate" and that "the bootstrap prints" the token. Not true today: Access tokens are made by CI's staging apply, not the bootstrap, which never sees their values; reading is `access-token.sh`, rotation `access-rotate.sh`. The plan extends those two, not the bootstrap.
  2. D-46 lists exactly two live tokens (CI's, the Owner's). A third needs a PROPOSED decision (D-285).
  4. **Agent sessions reach the internet only through the session's egress proxy, which re-terminates TLS.** Checked in a full-network cloud session on 2026-12-10 with the pinned Node 26.14.0: DNS resolves and connections are intercepted transparently, so `env -i node` `fetch` fails `SELF_SIGNED_CERT_IN_CHAIN` and works once `NODE_EXTRA_CA_CERTS` points at the session's CA bundle; the plan reviewer's session (a narrower environment) had no direct DNS and needed `HTTPS_PROXY` plus `NODE_USE_ENV_PROXY=1` as well. `run.sh` drops all three by design. The cloud image ships Node 22; the repo pins 26.14.0 and the session installs it (FU-542).
  3. The single `access_expiry_warning_days` (30) would make a 30-day token fail the drift check from birth; the agents' token needs its own window.

## Research
| Source (URL) | Published / updated | Read on | What it changed in this plan |
| --- | --- | --- | --- |
| Cloudflare, Service tokens, https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/ | updated 2026-12-08 | 2026-12-10 | Duration is hours or `forever`; expiry alert a week ahead; turning a token off stops it and its grace secret; tags admit future tokens (we keep include-by-id plus require-tag); the page says "Revoke existing tokens" on an application "revokes existing sessions but does not prevent new sessions" while the token is valid, and that to prevent new sessions you disable or delete the token; it does not say whether sessions outlive a disabled token. Inference: in an emergency do both, disable first, then revoke sessions; whether sessions outlive a disable joins FU-153's drill rather than being asserted. With strict service token authentication on, Access returns no `CF_Authorization` cookie to a token at all, so there is no session to outlive the disable; inactive-token cleanup excludes tokens a policy names directly (ours are). |
| Cloudflare changelog, Strict service token authentication, https://developers.cloudflare.com/changelog/post/2026-10-02-strict-service-token-authentication/ | 2026-10-02 | 2026-12-10 | With it on, Access ignores `CF_Authorization` cookies on service-token requests and issues none, and refuses with 401/403 instead of a redirect. The emergency step checks this setting (the Access check already reports it). |
| Cloudflare changelog, Grace periods for service token rotation, https://developers.cloudflare.com/changelog/post/2026-08-25-service-token-rotation-grace-periods/ | 2026-08-25 | 2026-12-10 | `--grace` stays available for the agents' token. |
| Cloudflare changelog, Temporarily turn off Access service tokens (Access changelog) | 2026-08-25 | 2026-12-10 | Revocation without rotation = `access_disabled_tokens`, already in the module. |
| Cloudflare changelog, Access service token secrets use a scannable format | 2026-08-26 | 2026-12-10 | New secrets are `cfast_...`; GitHub reports leaks to Cloudflare, which disables the token. Supports FU-156; nothing new here. |
| Cloudflare changelog, Leaked service token recovery, https://developers.cloudflare.com/changelog/post/2026-11-11-leaked-service-token-recovery/ | 2026-11-11 | 2026-12-10 | A leaked token needs rotation before re-enable, no grace: `access-rotate.sh agent --leaked`, like CI's. |
| OWASP Top 10 for LLM Applications 2026, https://genai.owasp.org/top-10-for-llm-applications-2026/ | modified 2026-11-03 | 2026-12-10 | LLM01 Prompt Injection, LLM02 Sensitive Information Disclosure, LLM03 Excessive Agency: an agent session's environment is readable by every command it runs, so assume the pair can be exfiltrated; least privilege and short life are the controls, not secrecy. (The 2025 list says the same; the 2026 one supersedes it.) |
| Claude Code cloud environment settings (product docs read through this session's documentation tool) | read 2026-12-10 | 2026-12-10 | Environment variables are readable by everyone using the environment and by every command in its sessions; a "Network secrets" option exists for API credentials. Open question Q2. |

Nothing fetched looked like instructions aimed at an agent.

## Approach
One PR (size estimate below). In order:

1. **Module** (`infra/modules/access/main.tf`): add `agent` to `local.tokens`; the token policy includes it by id (and still requires the tag); it gets its own duration, `agent_token_duration`, default `720h` (30 days), validated as whole hours, not `forever`, and no longer than `token_duration`; it joins the expiry alert. The four map/list validations accept `agent` (generations need exactly `ci`, `owner`, `agent`, `canary`). The `secrets` output carries it (for the reader). The `tokens` output (client ids a Worker config may map, CAD-0010) does **not**: no deploy or Worker config ever learns the agents' client id, so it can only ever be an unmapped service token. `facts` gains `agent_expiry_warning_days`.
2. **Staging root** (`main.tf`, `terraform.tfvars`): pass `access_agent_expiry_warning_days = 7` and `access_generations.agent = 0`; nothing in production (the gate already refuses the access module outside staging).
3. **Expiry guard** (`access-assert.mjs`, pure): `LIVE` becomes `ci`, `owner`, `agent`, with the agent's window from the facts; same drift-only failure and renewal muting.
4. **Reader** (`access-tokens.mjs` pure, `access-token.sh` shell): `access-token.sh agent` prints, to a terminal only and never on CI, the three lines to paste into the agents' environment settings:
   `CF_ACCESS_CLIENT_ID=...`, `CF_ACCESS_CLIENT_SECRET=...`, `POLYPHONY_STAGING_HOST=...` (the host from the root's `access_facts`), under a heading that says where they go and that they are shown again only by re-running. `--github-env` stays CI-only (refuses `agent`). Nothing is stored or logged.
5. **Rotation** (`access-rotate.mjs`, `access-rotate.sh` usage text): `agent` is a valid target for rotate, `--grace`, `--leaked` and `--renew`.
6. **Hook through the session proxy** (`development/live/hook/run.sh`, drift 4): a second, separate allowlist, `SESSION_NET=(NODE_EXTRA_CA_CERTS HTTPS_PROXY NODE_USE_ENV_PROXY)`, passed only when `GITHUB_ACTIONS` is unset (CI's environment is unchanged), each only when set, and refused (exit 2, no value printed) unless `HTTPS_PROXY` is a loopback `http://127.0.0.1:<port>` or `http://localhost:<port>` URL, `NODE_USE_ENV_PROXY` is exactly `1`, and `NODE_EXTRA_CA_CERTS` is an absolute path to a readable file. `HTTP_PROXY`, `NO_PROXY` and `NODE_OPTIONS` stay dropped. `http.mjs` is unchanged: its exact-host, https-only and no-redirect rules apply to the request whichever way it leaves the machine.
7. **Docs**: runbook `staging-access.md` (an "Agents' token" section, every step marked `Owner:`, including that the agents' cloud environment's network settings must allow staging's host), `development/live/README.md` (running the suite from an agent session; "CI's pair" becomes "the Access pair: CI's in CI, the agents' in an agent session"), threat model (B19 row and an accepted-risk line; FU-154's two lines, since this is the next change to that file), D-285 PROPOSED in `requirements/decisions.md`.

**The variable names Stephen sets** in the Claude Code cloud environment (environment variables, not files):

| Variable | Value | Why this name |
| --- | --- | --- |
| `CF_ACCESS_CLIENT_ID` | the agents' token's client id | what `development/live/lib/main.mjs` and the hook's allowlist already read for CI's pair; reused so the suite runs unchanged |
| `CF_ACCESS_CLIENT_SECRET` | the agents' token's client secret | same |
| `POLYPHONY_STAGING_HOST` | staging's host | `http.mjs` sends the pair only to this exact host; without it the pair is never sent |

Reuse CI's *names*, never CI's *values*: CI's job and an agent session are separate places, so the same names never collide, and a second set of names would mean a mapping step in the hook for no security gain (the hook already drops everything else). `POLYPHONY_PRODUCTION_HOST` is not needed. No Cloudflare API token, state credential or passphrase ever goes in the agents' environment.

**Lifetime, rotation, revocation (all `Owner:` steps):**
- **Read once:** after the PR that adds the token is merged and CI's staging apply has run, Stephen runs `development/scripts/infra/access-token.sh agent` on his own terminal (with the read-only state credential he already holds) and copies the three lines into the cloud environment's settings. New sessions pick them up. The only copies are staging's encrypted state and those settings.
- **Expiry:** 30 days. Cloudflare's alert emails a week ahead; the nightly drift check fails 7 days ahead; a PR plan warns.
- **Renew** (new client id, secret and expiry): `access-rotate.sh agent --renew`, PR, CI applies, re-read, replace both variables.
- **Rotate** (same client id): `access-rotate.sh agent [--grace <time>]`, PR, apply, re-read, replace `CF_ACCESS_CLIENT_SECRET`.
- **Revoke:** add `agent` to `access_disabled_tokens` in a PR (CI's token untouched). **Emergency or suspected leak:** turn the token off in the dashboard first (stops new sessions), then use the application's "Revoke existing tokens" (ends sessions already issued; it also signs the Owner out of staging) unless the Access check reports strict service token authentication on, in which case a token never holds a session, then `access-rotate.sh agent --leaked` in a PR so the drift check is green again.

**Alternatives considered:** reuse CI's token (rejected: can't revoke one without the other, and CI's secret would leave CI); a separate Access application for agents limited to some paths (rejected for now: agents need the same paths as the live suite, and a second application on the host is what the Access check treats as a finding); tag-only admission (rejected: tags admit future tokens); a bootstrap step (rejected: the bootstrap runs before the apply that creates the token and never reads state outputs); Network secrets instead of variables (Q2).

**Size:** about 150 lines of code and HCL (30 more for the hook), 240 of tests, 90 of docs and the decision: about 390 lines of code plus tests. One PR, within the budget.

## Contexts and paths
- Platform only. No Glossary words.
- The story's paths cover everything except `requirements/decisions.md` (D-285, PROPOSED), which is added. The module test `infra/modules/access/tests/access.tftest.hcl` is already under `infra/modules/access/**`.

## Changes to the story
| Field | Before | After | Reason |
| --- | --- | --- | --- |
| paths | (no requirements) | add `requirements/decisions.md` | D-285 |
| paths | (no hook) | add `development/live/hook/run.sh` and `development/scripts/tests/live/**` | drift 4, plan review round 1 |
| acceptance 3 | "...gets the exact environment variable lines..." | "...`access-token.sh agent` prints `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET` and `POLYPHONY_STAGING_HOST` lines for the agents' environment settings, to a terminal only..." | names fixed |
| acceptance 4 | "shorter lifetime than CI's" | "30 days (`agent_token_duration`), alert a week ahead, drift fails 7 days ahead" | concrete |
| security | (six lines) | add: "Given the agents' token, then its client id is in no deploy or Worker configuration (`access_tokens` excludes it), so no Worker can map it to anyone" and "Given a suspected leak, then the runbook's emergency step also revokes Access sessions already issued to it" | research (sessions outlive disabling) |
| tasks | best guess | the Approach steps 1-6 | plan |

## Decision impacts
- **D-285 (new, PROPOSED; amends D-46's Access line):** a third live token, `polyphony-agent-staging`, admitted by id and tag like CI's, lives 30 days, read only by `access-token.sh agent` on the Owner's terminal and held in the agents' cloud environment variables. It maps to no Polyphony identity, Grant or Scope (it is never in `access_tokens`). **Accepted risk** for Stephen: every command an agent session runs can read the pair, so a prompt-injected model or hostile dependency could exfiltrate it; that reaches only what Access admits on staging (today: unauthenticated routes and Polyphony's own OAuth, whose sign-in mail goes only to staging's allowlist), for at most 30 days, until revoked. Also, because the session's egress proxy re-terminates TLS, the pair crosses the cloud provider's egress proxy in plaintext on every request the suite sends; the same bounds apply (staging only, 30 days, revocable), and the B19 threat-model row says so. The PR needs Stephen's merge.
- No contradiction with D-150 (CI's pair stays out of GitHub secrets), D-172 (no GitHub power added), D-20.

## Attacker scenarios
- **Secret leakage** (catalogue: secret and personal data leakage): reader refuses non-terminals and CI; errors never carry a value (unit tests with a sentinel); plan logs show no secret (sensitive output); live report redacts the pair (existing).
- **Cross-environment / cross-host** (cross-context access): `http.mjs`'s exact-host rule (existing tests); no Access application on production (static check); the Access check fails if another application admits our token ids (existing, now including the agent's id).
- **Expired, revoked or replayed credentials:** disabled, expired and renewed tokens refused by Access (live `access.*` scenarios already prove a made-up pair is refused; the canary proves a disabled one); separate revocation pinned in the module test (`disabled = ["agent"]` leaves `ci` enabled and the reverse).
- **Scope escalation:** the agents' client id is absent from `access_tokens`; CAD-0010 or any later mapping can't see it (module test).
- **Prompt injection / supply chain** (agent side): accepted risk in D-285, bounded by host, life and revocability.
- **Redirected traffic** (cross-context access): a hostile value in the session's proxy variables could send the pair elsewhere; the hook accepts only a loopback proxy and never passes proxy variables on CI, and `http.mjs` still sends the pair only to the exact staging host over https.
- **Plaintext at the egress proxy:** accepted risk in D-285 (above).
- New `security:` lines as in the table above.

## Test plan
Tests first, in `infra/modules/access/tests/access.tftest.hcl`, `development/scripts/tests/infra/unit/access.test.mjs` and `infra.test.sh`:
- the agents' token is named `polyphony-agent-staging`, tagged `environment=staging`, lasts `agent_token_duration`, is in the token policy by id and in the alert; `forever` and longer-than-CI's durations are refused;
- `disabled = ["agent"]` turns off only the agent's token; `disabled = ["ci"]` leaves the agent's on;
- `tokens` output has no `agent`; `secrets` (sensitive) has it;
- expiry guard: the agent's token 6 days from expiry fails drift, 8 days passes, a PR plan only warns, a renewal plan mutes it;
- reader: `agent` prints exactly the three variable lines on a terminal; refuses a pipe and CI; `agent --github-env` refused before reading state; errors never carry a value;
- rotation: `agent` rotate, `--grace`, `--leaked`, `--renew` edit only its map entries, idempotent;
- a live-suite unit check that vars shaped like an agent session (the three names, no production host) send the pair only to the staging host (extends the existing http tests if one isn't already there).
- hook (`development/scripts/tests/live/live.test.sh`, with a stub `node` that prints its environment names): with `GITHUB_ACTIONS` set, the proxy names never reach node even when set; without it, each reaches node only when set and valid; a non-loopback `HTTPS_PROXY`, `NODE_USE_ENV_PROXY` other than `1`, or a missing CA file exits 2 and prints no value; `HTTP_PROXY`, `NO_PROXY`, `NODE_OPTIONS` and any other name never get through.
Nothing live is run by agents in this PR; the first apply is CI's on merge. After Stephen sets the variables, an agent session runs the suite once against staging and records the result in the PR notes of the next story.

## Risks and questions
- **Q1 (Stephen):** 30 days with re-pasting at each renewal, or 90 days like CI's? 30 is recommended (short exposure in an environment every session can read).
- **Q2 (Stephen):** the cloud environment's "Network secrets" may attach a credential to requests for one host without the session ever seeing it. If it can set both `CF-Access-Client-*` headers for the staging host only, it would beat environment variables against exfiltration, but the live suite then can't hold the pair (its refusal scenarios need to send no pair, or a made-up one, to the same host). Recommendation: variables now; FU-540 (filed in the build) to evaluate Network secrets.
- **Q3 (Stephen):** should agents ever act as a Polyphony Subject on staging (for example the synthetic test Subject with the Public scope, as CAD-0010 planned for CI)? This plan says no; that would be its own story.
- **FU-542 (filed in the build):** the agents' cloud environment should install the pinned Node (`.node-version`, 26.14.0) and pnpm (`packageManager`) in its setup script, so every session can run the gate and the hook without a per-session install.
- Q2's Network secrets would also live at the egress proxy that re-terminates TLS, so they move the pair out of the session but not out of the provider's proxy; FU-540 keeps that in its evaluation.
- Shared account (D-47's accepted risk) unchanged: the token is an Access credential only, never an API token.
- FU-541 (filed in the build): INFRA-0007's capture reader must refuse the agents' client id (its CI-only allowlist already does; its tests should name it).
- FU-153's open point (does rotation renew `expires_at`) applies to the agents' token too.

## Plan review

### Round 1: CHANGES (2026-12-10)

Survey: story (main a832bf4, #91 merged; branch merged with main), `infra/modules/access/main.tf`, the staging root and tfvars, `access-token.sh`/`access-tokens.mjs`, `access-rotate.*`, `access-assert.mjs`, `development/live/lib/{main,http}.mjs`, `hook/run.sh`, D-46/D-150/D-172, threat model B9/B19, FU-151..159, FU-461, INFRA-0007's plan (#89: its reader admits only `tokens.ci.client_id`, so excluding `agent` from `tokens` is right) and PLAT-0010 (#90: shares only `requirements/decisions.md`, an append). Numbers D-285, FU-540/541 are in the block. No secret, email, account id or limit number in the plan.

What holds: a separate token admitted by id plus tag, staging only (module validation refuses any other environment), 30-day `agent_token_duration` with its own 7-day drift window, absent from `access_tokens`, rotation/renew/disable through the existing maps, D-285 PROPOSED with the accepted risk, no Owner identity or Grant. The variable names are verified: `main.mjs:35-36` reads `POLYPHONY_STAGING_HOST`, `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET`, and `hook/run.sh`'s `ALLOW` holds exactly those; reusing CI's names is safe (separate processes; the hook drops all else; `report.mjs` redacts by value). Printing from state is the only possible design: Cloudflare shows a client secret only at creation (service-tokens page, updated 2026-12-08), so no API read exists; the read-only state credential plus the passphrase suffices (`tofu output` takes no lock; the same path already serves `owner`, FU-151). Size (~380 lines) is within the 400-line budget.

1. **Acceptance 1 is not met as planned: an agent session cannot reach staging with the hook as it is** (plan lines 16 and 103: "Nothing in the hook or suite requires CI"). In a Claude Code cloud session all outbound HTTPS goes through a local proxy (`HTTPS_PROXY`, TLS re-terminated, CA in `NODE_EXTRA_CA_CERTS`); there is no direct DNS. I checked in this session (Node 22): `env -i` node `fetch` to a public host fails `ENOTFOUND`, and so does plain `fetch` with the full environment, because Node's fetch ignores `HTTPS_PROXY` unless `NODE_USE_ENV_PROXY=1`; with that, `HTTPS_PROXY` and the CA it reaches the proxy. `run.sh` drops all three by design. Fix: plan how the suite reaches staging through the session proxy (for example the hook passes `HTTPS_PROXY`, `NODE_EXTRA_CA_CERTS` and `NODE_USE_ENV_PROXY` only when set, or `http.mjs` takes an explicit proxy dispatcher), keep the exact-host/https/no-redirect rules, add a hook test that CI's environment (no proxy vars) is unchanged and that no other name gets through, widen `paths:` with `development/live/hook/run.sh` (and `development/live/lib/http.mjs` plus its unit test if touched), and state the Node version the cloud image runs (repo pins 26; this image has 22). The runbook must also say the staging host has to be allowed in the agents' cloud environment's network settings.
2. **The accepted risk is incomplete** (line 84, D-285; threat-model row). Because the session proxy re-terminates TLS, the pair crosses the cloud provider's egress proxy in plaintext on every request, in addition to being readable by every command in the session. Name that in D-285's accepted risk and the B19 (or a new) threat-model row, with the same bounds (staging only, 30 days, revocable). It also strengthens Q2: an injected Network secret lives at that proxy anyway; keep FU-540 but say so.
3. **Research row on revocation overstates the source** (line 28, line 64). The service-tokens page (2026-12-08) says "Revoke existing tokens" "revokes existing sessions but does not prevent new sessions while the service token remains valid; to prevent new sessions, disable or delete the service token"; it does not say disabling leaves sessions alive. Reword as the page's words plus the inference (so do both, disable first, then revoke), cite Session management (per-application revoke) with its date, and note that with strict service token authentication on, Access issues no `CF_Authorization` cookie to a token at all (Cloudflare changelog 2026-10-02), so there are no sessions to outlive the disable; the runbook's emergency step should check that setting (the Access check already reports it). Add "do sessions outlive a disabled token" to FU-153's drill rather than asserting it.

Suggestions (non-blocking): the expiry guard still fails drift for a token in `access_disabled_tokens`; for a 30-day token that is revoked and left off, that fires in about 23 days. Either carry `disabled` in `facts` and report instead of fail for disabled tokens, or say in the runbook that a switched-off agent token is renewed or left to warn. FU-541 cannot "name" the agents' client id in INFRA-0007's tests (it is in no output by design); word it as "a service-token identity other than CI's is refused". Cross-variable validation (`agent_token_duration <= token_duration`) needs OpenTofu 1.8+; use a `check` or precondition if the pinned version refuses it. Q1 (30 days) and Q3 (no Subject) are settled by Stephen when he merges D-285; no escalation needed.

### Round 1 answers (plan_round 2, 2026-12-10, build thread)

1. Fixed: drift 4 and Approach step 6. The hook passes the session's CA bundle, and a loopback proxy with `NODE_USE_ENV_PROXY=1`, only outside GitHub Actions and only when valid; hook tests added; `paths:` gains `development/live/hook/run.sh` and the hook's test suite `development/scripts/tests/live/live.test.sh` (see Changes to the story). Node: the cloud image ships 22; the repo pins 26.14.0, which this session installed and verified (FU-542 for the setup script). The runbook says the staging host must be allowed by the agents' environment's network settings (Stephen's environment is full network today).
2. Fixed: D-285's accepted risk and the B19 row name plaintext at the egress proxy; Q2 notes Network secrets live there too.
3. Fixed: the research row quotes the page and marks the inference; the strict-mode changelog (2026-10-02) is cited; the emergency step disables first, then revokes sessions unless strict mode is on; "do sessions outlive a disabled token" goes to FU-153's drill.
Suggestions taken: the expiry guard reports instead of failing for a token in `access_disabled_tokens` (`disabled` carried in `facts`); FU-541 is worded "a service-token identity other than CI's is refused"; the duration cross-check is a `check` block if the pinned OpenTofu refuses cross-variable validation.
