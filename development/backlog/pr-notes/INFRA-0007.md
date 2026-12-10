# PR notes: INFRA-0007 Staging's mail capture store (PR 3 of 5: the reader)

## What was built
PR 3 of the five-PR chain under the approved plan: the Access-checked reader. The Worker stays in `held.json`, so nothing deploys yet.
- **Domain** (`src/domain/reader.ts`, pure):
  - `takeHead` checks the path (exactly `/_mail-capture/take`, else 404), the method (POST, else 405), the media type (`application/json`, optionally `charset=utf-8`, else 415) and the declared size (at most `MAX_TAKE_BODY_BYTES`, else 413).
  - `takeBody` accepts exactly `{"since": <integer ms>}`, else 400 `bad_request`. `takeSince` refuses a `since` older than retention or ahead of now beyond `MAX_CLOCK_SKEW_MS` (400 `since_out_of_range`).
  - `admit` lets in only a `ServiceToken` whose client id is CI's exactly. The Owner, the owner token, the agents' token (FU-541) and look-alike ids are refused.
  - `readerConfig` reads `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` and `ACCESS_CI_CLIENT_ID`. If any is missing, malformed or an unfilled placeholder, nobody reads.
- **Shell:**
  - `src/shell/access_gate.ts` follows Cadence's gate pattern. It checks the assertion with Counterpoint's `verifyAccessAssertion`. It caches the team's certs and refetches them for an unknown key at most once per `CERTS_REFETCH_MS`. A certs failure refuses, so it fails closed.
  - `src/shell/reader.ts` runs head checks, then config, then the Access check, then `admit`, then a bounded body read, then `takeBody`, then the store's read-once `take`. Every Access or identity refusal is the same `403 {"error":"forbidden"}`. Every answer is `no-store` and `nosniff`.
  - `src/shell/bounded.ts` is the bounded stream read, now shared by `email()` and the reader.
- **Entry** (`src/index.ts`): `createCapture({ fetchCerts, now })` builds the Worker, so tests inject synthetic certs. The default export fetches the team's certs.
- Package: `@polyphony/counterpoint` (workspace) and `@polyphony/testkit` (dev, tests only), as Cadence has them.

## Why
The store holds live Sign-in links, so it is readable only the way CI already reads staging: through Access with CI's own service token. The Worker re-checks the assertion itself rather than trusting the path (B19, CAD-0002's pattern), and every other identity gets the same answer.

## How it's tested
- `test/domain/reader.test.ts` (local project):
  - The head: path, below-path, GET, no media type, form, `application/jsonp`, over-bound and malformed lengths.
  - The body: not JSON, array, null, no `since`, an extra key, string, fractional.
  - `since` at and past both edges.
  - `admit`: CI; refused for the Owner, the owner token, the agents' token and a prefix look-alike.
  - Config: refused for each fact missing or malformed and for an unfilled placeholder.
- `test/store/reader.test.ts` (staging project, real local Durable Object, real Counterpoint over the testkit's synthetic team and keys):
  - CI's token gets the link once, `no-store` and `nosniff`. An empty store answers an empty list.
  - Each of these gets the same 403 and the message stays: no assertion, an empty one, a forgery by another key, expired, another audience, another issuer, the Owner, the owner token, the agents' token, `alg=none`.
  - A certs failure refuses. A Worker without Access facts, without CI's id, or with an unfilled placeholder refuses even CI.
  - Malformed requests get fixed answers and the message stays.
- `test/routes.test.ts` (all three projects, the Worker's own wrangler env) replaces the skeleton test. It covers fixed refusals for other paths and methods, and 403 for a well-formed take when the env carries no Access facts.
- Mutations checked: `admit` ignoring the client id fails 5 tests; the reader skipping `admit` fails 3.
- Full gate run locally before pushing; suites also under `unshare -rn`, as CI runs them.

## Deviations from the approved plan
- The certs-fetch gate is copied from Cadence's rather than moved to a shared module (the plan left that to the reviewer): about 50 lines, and moving it would touch Cadence's paths in this story.
- Refusals by Access and by identity share one 403 body, so a probe learns nothing about which check failed.

## New dependencies
None from outside the workspace (`@polyphony/counterpoint`, `@polyphony/testkit`).

## Blockers
Merges after PR 2, which merges after PR 1 (#97, Stephen's merge for D-280).

## Follow-ups
None new.

## Surprises
- None.

## What slowed me down
A fresh worktree has no Counterpoint WASM build, so the gate's `edge-wasm` step has to run before the package's own tests can.
