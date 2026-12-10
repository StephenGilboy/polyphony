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

## Adding a component's scenarios

A boundary story adds its live replay as a folder `development/live/<component>/`:

- `index.mjs` exports `scenarios`, a list of plain records. The runner discovers every `development/live/<component>/index.mjs` (not `lib/` or `hook/`). Scenarios may live in other modules of the folder (for example `scenarios.mjs`, unit-tested in `development/scripts/tests/live/unit/<component>.test.mjs` with `unit/fake.mjs` and `createHttp`; `live.test.sh` runs every `*.test.mjs` under `development/scripts/tests/live/`), and the folder gets its `index.mjs` only once the component is deployed, so the runner doesn't select scenarios for a component that answers nothing yet.
- Each record has:
  - `id`: `<component>.<name>`, lower-case words and hyphens; the component is the folder's name, and ids are unique;
  - `title`: Given/When/Then words;
  - `boundary`: the threat model's B-row it replays;
  - `environments`: `["staging"]`, `["production"]` or both;
  - `needs`: `[]`, or `access` (CI's Access pair, staging only) and `workers-dev` (the subdomain and live version ids);
  - `targets(ctx)` (optional): what it would check. An empty list reports `none deployed` before needs are looked at;
  - `run(ctx)`: resolves `{ ok, detail }`. `detail` is status codes, header names and fixed words only, never a response body or a header value.
- A selected scenario whose need isn't available fails, naming the need; it never skips.
- `ctx` has `env`, `host`, `hosts`, `url(path)` (the environment's host), `http`, `components` (`deployed`, `stagingOnly`, `held`) and `workersDev` (`subdomain`, `versions`; `subdomain` is null when the account has no workers.dev subdomain).
- Every request goes through `ctx.http.request(url, { method, headers, body, withAccess })` (`lib/http.mjs`): https only, never following a redirect, and CI's Access pair (`withAccess: true`) only to the staging host exactly. `lib/http.mjs` also says who refused (`refusedBy`: Access, a Worker's JSON reason, or other).
- Nothing in the folder imports `@polyphony/testkit/authority`, `testToken` or any test key, and no testkit module other than its environment facts (`edge/packages/testkit/src/environments.ts`, which imports nothing) enters the process that holds CI's Access pair. A check that needs a Polyphony token mints a short-lived one on staging through the normal flow (FU-460); there is no other source.

## The hook

`development/live/hook/run.sh <staging|production> --select <selector>` starts `lib/main.mjs` with an allowlisted environment only: the hosts, CI's Access pair, the workers.dev subdomain and version ids, the step summary file, `PATH` and `HOME`, through `env -i` (so a name that is not a shell identifier is dropped too). API tokens, state credentials, passphrases, held-back secrets, the TOTP secret and `NODE_OPTIONS` are dropped before node starts.

## The report

Every write goes through `lib/report.mjs`, which redacts the secret values it was given and anything shaped like an email, a JWT or an Access secret, on stdout, in annotations, in the step summary and in the top-level error handler.

## Reading staging's Sign-in mail (INFRA-0007)

A scenario that signs in through the real flow reads the Sign-in link from staging's capture store with `takeSignInLinks(ctx, { since })` (`mail-capture/client.mjs`). Each link it returns is already registered with the report's redactor (`ctx.addSecret`), so it is redacted on stdout, stderr, the `::error` lines and the step summary. `addSecret` refuses a value too short to redact. See `development/runbooks/staging-mail-capture.md`.
