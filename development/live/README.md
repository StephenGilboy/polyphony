# Live checks

The live check suite (OPS-0003) proves on a deployed environment, over the network, that Polyphony does what it should and refuses what it must. It runs after every staging deploy, every night against staging, and after every production deploy. A failure names the scenario, as a line, an annotation and a row in the run's summary, and a failed `staging-live` job stops promotion to production.

## The runs

Every run names what it runs with `--select`; nothing is inferred from the environment alone. An empty selection fails the run.

| Run | Where | Selection | Holds |
| --- | --- | --- | --- |
| staging job, after the Workers | `development/scripts/deploy/staging.sh` | `staging --select component:reachability` | the workers.dev subdomain and each Worker's live version ids (it holds the API token that reads them) |
| `staging-live`, after every merge and nightly (`live-nightly.yml`) | `development/scripts/deploy/staging-live.sh check` | `staging --select without-need:workers-dev` | CI's staging Access pair |
| production job, after the deploy | `development/scripts/deploy/production.sh` | `production --select without-need:access` | the workers.dev subdomain, when production has Workers |

`staging-live`'s selector takes every staging scenario except those that need the workers.dev subdomain, so a new component folder's `index.mjs` joins the merge and nightly runs with no script change.

Checks that need a Polyphony token (Cadence's end-to-end check, Tonic's Tool list, `tonic.profile` and unknown-Tool checks) run only on a run that may send a Sign-in mail (the nightly), and share that run's one sign-in (`signInOnce` in `fermata/scenarios.mjs`). The attack pass (FER-0006, `attack/`) signs in once more with its own clients, because it spends its codes and tokens on refusals and ends its Grant; so a run sends at most two mails. Its `attack.audience` also sends the staging token once to production's `/mcp`, without CI's Access pair, and passes only on Cadence's own 401 `invalid_token`: no host, no answer or any other refusal fails it (FU-640), so an agent's run that may send mail sets `POLYPHONY_PRODUCTION_HOST` too. A deploy's run reports all of them as `none deployed`. When no Sign-in mail arrives (staging's hourly budget per address), the attack scenarios pass with a `WARNING: not run` detail rather than fail, except `attack.audience`, which fails because production wasn't asked (FU-640). The attacks that need no token (`attack/probes.mjs`) run on every staging run, except DCR abuse and the floods (`attack.limits`), which run only on the nightly and last of all, because they leave the run's network over the OAuth limit for a minute.

## Route checks (PLAT-0020)

`routes/` makes one scenario per route-table row (`ROUTE_TABLE` in `edge/packages/testkit/src/environments.ts`) per environment, id `routes.<env>-<component>-<path slug>`. Staging asks every row staging serves and every row production serves, through Access; production asks its own rows with no credential. A row passes when its Worker answered: below 500 with a signal the Worker sets (a Worker's JSON reason or `X-Content-Type-Options`), because a path no route takes answers the origin's 522; a page production serves (an exact row) must answer 200. A prefix row is asked at its bare path. Overture's catch-all row (D-425) is asked at paths no other row takes, staging-only rows among them on production, and each must be Overture's 404 (`routes.<env>-overture-outside-exact`). Every page production serves is asked again with a query string and must answer 200 (`routes.<env>-overture-query`, FU-921). They run last. The signal relies on nothing at the zone adding `X-Content-Type-Options` to the origin's 522 (probed on both hosts on 2026-12-17): turning on a zone-wide rule that adds it, such as Cloudflare's managed security-headers transform, would make these checks pass for paths no Worker owns. A new row in the route table gets its checks with no change here; `reachability.production-routes` covers the other half, that staging-only and held Workers don't answer on production.

## Adding a component's scenarios

A boundary story adds its live replay as a folder `development/live/<component>/`:

- `index.mjs` exports `scenarios`, a list of plain records. The runner discovers every `development/live/<component>/index.mjs` (not `lib/` or `hook/`). Scenarios may live in other modules of the folder (for example `scenarios.mjs`, unit-tested in `development/scripts/tests/live/unit/<component>.test.mjs` with `unit/fake.mjs` and `createHttp`; `live.test.sh` runs every `*.test.mjs` under `development/scripts/tests/live/`), and the folder gets its `index.mjs` only once the component is deployed, so the runner doesn't select scenarios for a component that answers nothing yet.
- Each record has:
  - `id`: `<component>.<name>`, lower-case words and hyphens; the component is the folder's name, and ids are unique;
  - `title`: Given/When/Then words;
  - `boundary`: the threat model's B-row it replays;
  - `environments`: `["staging"]`, `["production"]` or both;
  - `needs`: `[]`, or `access` (CI's Access pair, staging only), `workers-dev` (the subdomain and live version ids) and `production-host` (`POLYPHONY_PRODUCTION_HOST` on a staging run, for the one check that shows production refuses a staging token, FU-640);
  - `targets(ctx)` (optional): what it would check. An empty list reports `none deployed` before needs are looked at;
  - `order` (optional): `"last"` runs it after every other selected scenario (discovery order within each group), for scenarios that may trip a limit for the run's network, such as floods. No other value is allowed;
  - `run(ctx)`: resolves `{ ok, detail }`. `detail` is status codes, header names and fixed words only, never a response body or a header value.
- A selected scenario whose need isn't available fails, naming the need; it never skips.
- `ctx` has `env`, `host`, `hosts`, `url(path)` (the environment's host), `http`, `components` (`deployed`, `stagingOnly`, `held`), `workersDev` (`subdomain`, `versions`; `subdomain` is null when the account has no workers.dev subdomain) and `runKind`: `nightly` on `live-nightly.yml` (or, outside Actions, with `POLYPHONY_LIVE_SIGN_IN_MAIL=1`), otherwise `deploy`. A scenario that is costly to run every merge (a capped flood) targets nothing unless `runKind` is `nightly`.
- Every request goes through `ctx.http.request(url, { method, headers, body, withAccess })` (`lib/http.mjs`): https only, never following a redirect, and CI's Access pair (`withAccess: true`) only to the staging host exactly. When no Worker answers a GET to the run's own host (the origin's 522 or 523), it asks again every 3 seconds, because right after a deploy a new route seems not to be on all of Cloudflare's servers yet (FU-989). All requests of a run share 2 minutes for this, so a missing route still fails, and the run shows how long it waited, in its log, as a warning and in its summary. `lib/http.mjs` also says who refused (`refusedBy`: Access, a Worker's JSON reason, or other).
- For a while after a deploy, Cloudflare can still serve a Worker's old version, so a run that isn't the nightly asks some failing checks again (`lib/settle.mjs`, FU-1073): every 5 seconds, until the same 2 minutes are up. Once they pass, every check that can run twice does, because the old version may have given the earlier passes. The run warns, and says which checks failed at first and why, and which ran only once and so may have met the old version. A page that stays wrong still fails.
  - Asked again: the checks named in `lib/settle.mjs` and every `routes.*` check except the paths that must not be served. Name a new check there only if it reads what a public page or metadata says, and changes and spends nothing. Any other check's first failure is final.
  - A check that only proves a refusal stays off that list. A listed check that also proves one returns `final: true` (`failForGood` in `fermata/scenarios.mjs`) when that part fails, and is never asked again. These do:
    - `overture.draft-link` and `production.draft-link`: a page or a redirect is served, or the draft page comes without its protections. Only a 404 or an error without the page's own words may be asked again.
    - `overture.home-page`: a page nobody published is served or redirects.
    - `overture.chat-page`: an inline script.
    - `cadence.metadata`, `fermata.metadata` and `production.metadata`: anything wrong in a document that came, a Private Scope offered included. Only a missing document or a wrong list of the live Public Scopes may be asked again.
- Nothing in the folder imports `@polyphony/testkit/authority`, `testToken` or any test key, and no testkit module other than its environment facts (`edge/packages/testkit/src/environments.ts`, which imports nothing) enters the process that holds CI's Access pair. A check that needs a Polyphony token mints a short-lived one on staging through the normal flow (FU-460); there is no other source.

## The hook

`development/live/hook/run.sh <staging|production> --select <selector>` starts `lib/main.mjs` with an allowlisted environment only: the hosts, the Access pair (CI's in CI, the agents' in an agent session), the workers.dev subdomain and version ids, the step summary file, `PATH` and `HOME`, through `env -i` (so a name that is not a shell identifier is dropped too). API tokens, state credentials, passphrases, held-back secrets, the TOTP secret and `NODE_OPTIONS` are dropped before node starts.

From a coding-agent session (D-285, INFRA-0008), the same command runs against staging with the agents' own Access pair, which the Owner puts in the agents' cloud environment under the same names as CI's (`CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET`, `POLYPHONY_STAGING_HOST`; the runbook `development/runbooks/staging-access.md` says how). Put Node from `.node-version` first on `PATH`. The session reaches the internet only through its egress proxy, which re-terminates TLS, so outside GitHub Actions the hook also passes `NODE_EXTRA_CA_CERTS` (an absolute path to a readable file) and, when set, `HTTPS_PROXY` (a loopback `http://` URL only) with `NODE_USE_ENV_PROXY=1`; any other shape exits 2 without printing the value, so on your own terminal unset a non-loopback `HTTPS_PROXY` for the run (`env -u HTTPS_PROXY development/live/hook/run.sh ...`). On GitHub Actions none of these pass, so CI's environment is as before. `https_proxy`, `HTTP_PROXY`, `ALL_PROXY`, `NO_PROXY` and the session's own `NODE_USE_ENV_PROXY` never pass. `http.mjs`'s https-only, exact-host and no-redirect rules run before `fetch`, so they hold through the proxy.

## The report

Every write goes through `lib/report.mjs`, which redacts the secret values it was given and anything shaped like an email, a JWT or an Access secret, on stdout, in annotations, in the step summary and in the top-level error handler.

## Reading staging's Sign-in mail (INFRA-0007)

A scenario that signs in through the real flow reads the Sign-in link from staging's capture store with `takeSignInLinks(ctx, { since })` (`mail-capture/client.mjs`). Each link it returns is already registered with the report's redactor (`ctx.addSecret`), so it is redacted on stdout, stderr, the `::error` lines and the step summary. `addSecret` refuses a value too short to redact. See `development/runbooks/staging-mail-capture.md`.
