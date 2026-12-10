# PR notes: INFRA-0007 Staging's mail capture store (a chain of five PRs; newest first)

## What was built
### PR 4: infra
PR 4 of the five-PR chain under the approved plan: switching the capture store on, staging only. Built on PR 5 (its runbook) and PR 3.
- **The rule** (`infra/modules/mail-capture`, called only by `infra/roots/staging/mail-capture.tf`): one `cloudflare_email_routing_rule`, literal `to` = `capture@<staging host>`, action `worker` = `polyphony-mail-capture-staging`, named `polyphony-mailcapture-staging`. `count` is 1 only when `data "cloudflare_workers_scripts"` lists that Worker. Its inputs refuse any environment but staging, any other Worker, and a local part with `+`, a dot or capitals. Outputs `mail_capture_address` (sensitive) and `mail_sending_domain`.
- **Static checks** (`static-checks.mjs`): `mail-capture` is a staging-only module like `access` (production or shared calling it fails `mail-capture-staging-only`), and `cloudflare_email_routing_rule` joins the naming rule.
- **The bootstrap's mail step** (D-281, Stephen's Dec 10 choice): with staging's host known and before any GitHub write, it mints a one-off token (`polyphony-bootstrap-email-staging`: Zone Settings Write and Email Sending Write on the zone, one day), refuses if Email Routing is off on the apex (FU-135), enables Email Routing DNS and onboards Email Sending on staging's host if missing, deletes the token on every path, then records the host as staging's `POLYPHONY_STAGING_MAIL_HOST` (in `settings.json`, so drift checks it). Re-runs skip it; `--rotate staging-mail` re-checks. A staging host that isn't a plain DNS name refuses up front.
- **The deploy**: `{{mail-capture-address}}` (staging only) fills `MAIL_CAPTURE_ADDRESS` from staging's `mail_capture_address` output, through `access-facts.mjs` (required, well formed), `cli.mjs` (masked) and the guard (`POLYPHONY_MAIL_CAPTURE_ADDRESS`), and only when its domain is staging's host exactly. `mail-capture` moves from `held.json` to `staging-only.json`.
- **FU-532**: the guard refuses every wrangler command for a `NEVER_PRODUCTION` Worker with `--env production`.
- **Docs**: D-281; the runbook's "Switching it on" (the three pieces, the first-time order with the before-and-after apex `dig`, turning it off); the bootstrap runbook's mail step and `--rotate staging-mail`; `self-hosting.md` row; story acceptance 4 and paths updated; FU-530, FU-531, FU-534, FU-535 filed, FU-532 closed.

- **Pre-flight** (`development/scripts/infra/lib/mail-preflight.mjs`, FU-536): read-only. Checks the apex's MX and SPF are Cloudflare's (FU-135) and staging's deploy token spec has Email Routing Rules Write, lists every gap at once, and keeps the apex's records (`--save`) for the after check (`--before`), where any change on the apex stops the chain. The runbook's first-time order now starts and ends with it; turning it off has no dashboard step.
### PR 5: live
PR 5 of the five-PR chain under the approved plan: the live side, the threat-model row, the runbook. It is green whether or not the infra PR (4) has landed.
- **`addSecret`** (`development/live/lib/report.mjs`): the redactor now holds a value set that grows, and `redact.add(value)` adds to that same set. `createOutput` exposes it as `addSecret`, so a value added after the output exists is redacted on stdout, stderr, the `::error` lines and the step summary. A value under `MIN_SECRET_CHARS` (the redactor's old minimum, 4) is refused with a throw, never silently kept. `buildContext` passes it to scenarios as `ctx.addSecret`; without a report it throws a `LiveCheckError`.
- **Client** (`development/live/mail-capture/client.mjs`):
  - `takeSignInLinks(ctx, { since, deadlineMs, pollMs })` posts `{"since"}` to `/_mail-capture/take` through Access with CI's pair, polls until links arrive or the deadline passes, and registers each link with `ctx.addSecret` before returning it.
  - It fails with fixed words: "the capture store answered <status>" or "no Sign-in mail arrived before the deadline".
  - This is what FER-0003 and FER-0007's replay call (FU-463, FU-530).
- **Scenarios** (`development/live/mail-capture/index.mjs`, B21, staging):
  - `refuses-without-credentials` and `refuses-made-up-pair`: Access refuses.
  - `refuses-bad-requests` (CI's pair): GET gets 405, another path 404, a form 415, a malformed body 400, each the Worker's fixed reason.
  - `ci-takes-once`: 200, `no-store`, `nosniff`, an empty list when taking from now.
  - `forged-assertion-widens-nothing`: CI's pair plus a forged `Cf-Access-Jwt-Assertion` gets the same 200 and empty list.
  - Each targets `mail-capture` only while it is deployed, so while it is held they report "none deployed". The staging live suite (`without-need:workers-dev`) picks them up with no workflow change.
- **Docs**: threat-model row **B21** (Mail to staging's capture store to CI); runbook `development/runbooks/staging-mail-capture.md` (what it keeps, reading it, emptying it, the checks; the switching-on steps come with PR 4); live README section; FU-461 done; story paths widened.

### PR 3: the reader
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

### PR 2: the store
PR 2 of the five-PR chain under the approved plan: the store and the email() handler. The Worker stays in `held.json`, and the capture address arrives as a placeholder with PR 4, so nothing deploys or receives mail yet.
- **Domain** (`edge/workers/mail-capture/src/domain/`, pure):
  - `acceptEnvelope` runs before a byte is read. The recipient must equal the capture address exactly: the local part as is, so `capture+x@` and `Capture@` are refused, and the domain case-insensitively. `rawSize` must be within `MAX_MAIL_BYTES`.
  - `acceptMail` adds the header checks. The topmost `Authentication-Results` must have authserv-id exactly `mx.cloudflare.net` and exactly one `dmarc` result whose token is `pass`. Comments are dropped first, quoted strings refuse, and there is no DKIM-only branch. There must be exactly one `From` field holding exactly one plain address whose domain is staging's host (case aside; subdomains and look-alikes are refused).
  - `headerFields` reads the header block in order, unfolded, and refuses a malformed block or one with hundreds of fields.
  - `linksIn` keeps only `https://<staging host>/...` links from the plain-text part: default port, no userinfo, distinct, each at most `MAX_LINK_CHARS`, at most `MAX_LINKS`.
  - `captureConfig` reads `MAIL_CAPTURE_ADDRESS`. It refuses an unset or non-plain address by naming the variable, never echoing the value.
  - `limits.ts` holds the fixture's bounds (size, links, stored messages, retention).
- **Store** (`src/shell/store.ts`): `CaptureStore`, one SQLite-backed Durable Object with one fixed instance and a `captured(id, received_at, links)` table.
  - `put` sweeps expired rows, refuses `full` at `MAX_STORED`, inserts, and arms the alarm for the oldest row's expiry.
  - `take(since, now)` selects and deletes in one `transactionSync` (read once) and never returns an expired row.
  - `alarm` deletes everything past retention and re-arms, or clears the alarm when the table is empty.
- **email()** (`src/shell/email.ts`): applies the envelope check, then reads the stream bounded to `MAX_MAIL_BYTES` (a body larger than its stated size is refused), then the header checks, then parses with `postal-mime` and keeps only `linksIn` of the text part, then calls `put`.
  - Every refusal is `setReject("mail-capture: <word>")`.
  - A missing capture address throws, which Email Routing treats as a temporary refusal, before anything is read.
  - It never forwards, replies or logs.
- **wrangler.jsonc**: the `CAPTURE_STORE` Durable Object binding and its `new_sqlite_classes` migration at every level, since an env inherits no bindings. It has no OpenTofu resource and no id placeholder. The environments check passes.

### PR 1: guards
PR 1 of the five-PR chain under the approved plan: the guards that keep the capture Worker on staging only, before it holds anything.
- **Route table** (`edge/packages/testkit/src/environments.ts`): a row may name the deployed `environments` it applies to (default both). New component `mail-capture`, one row, `/_mail-capture` prefix, staging only, so production's routes and route template for it are empty. `NEVER_PRODUCTION = ["mail-capture"]` beside the table.
- **Environments check** (`rules.mjs`): new rule `never-production`: a `NEVER_PRODUCTION` component's `env.production` holds no routes and no placeholder. New placeholder `{{access-ci-client-id}}`, staging only, filled from `POLYPHONY_ACCESS_CI_CLIENT_ID` and checked as `<id>.access` (`ACCESS_CLIENT_ID_RE`).
- **Guard** (`guard.mjs`): `accessFactsFrom` also reads `POLYPHONY_ACCESS_CI_CLIENT_ID`: optional, never without the team domain and audience, refused by name (never value) when malformed.
- **Deploy**: `access-facts.mjs` also keeps CI's client id from the `access_tokens` output and refuses a staging state without a well-formed one; `cli.mjs` masks it and passes it to the guard; `workers.mjs` `componentsFor` refuses production when a `NEVER_PRODUCTION` Worker is on neither deploy list.
- **Skeleton Worker** `edge/workers/mail-capture` (`polyphony-mail-capture-{local,staging,production}`): staging route from the table, staging vars `{{access-team-domain}}`, `{{access-aud}}`, `{{access-ci-client-id}}`; production has no routes and no placeholders. Its `fetch` answers a fixed 404 (`no-store`, `nosniff`) and keeps nothing. Listed in `held.json` only (not `staging-only.json`: `componentsFor` refuses a Worker on both), so no environment deploys it until PR 4.
- **D-280** PROPOSED; environments README rows (`{{access-ci-client-id}}`, `never-production`, environment-limited rows); story updated from the approved plan.

## Why
### PR 4: infra
CI's staging token can't enable Email Routing on a subdomain or onboard Email Sending without Zone Settings Write, which on the shared zone would reach production (D-47). Stephen chose the bootstrap for that one-time step (D-281); OpenTofu keeps the rule, which needs only what CI already has. Gating the rule on the Worker's existence means the order of the first apply and deploy never matters.

### PR 5: live
FER-0003's sign-in replay needs the link without ever printing it. Registering it with the one redactor before any scenario sees it means no later output path can leak it. The scenarios replay B21 over the network the way OPS-0003 replays B19 and B2.

### PR 3: the reader
The store holds live Sign-in links, so it is readable only the way CI already reads staging: through Access with CI's own service token. The Worker re-checks the assertion itself rather than trusting the path (B19, CAD-0002's pattern), and every other identity gets the same answer.

### PR 2: the store
This is the store's whole trust decision, kept pure and tested row by row: what counts as staging's own authenticated mail, and the one thing kept from it. The Durable Object gives an atomic read-and-delete and an alarm for retention without waiting on FU-440's D1/KV id fill.

### PR 1: guards
The capture store is a new trust boundary that must never exist on production. Putting the route, rule, deploy refusal and CI's client id in place first means every later slice lands behind guards that already hold, and the Worker stays held until its Email Routing rule exists.

## How it's tested
### PR 4: infra
- `infra/modules/mail-capture/tests/mail-capture.tftest.hcl` (mock provider, run by the gate's infra step): one literal rule to the staging Worker once it exists, none before; production, another Worker and a `capture+x` local part each refused.
- `static-checks.test.mjs`: production calling the module fails; staging calling it passes; a rule named outside the template fails naming.
- `infra/unit/mail-capture.test.mjs`: the production and shared roots mention no routing rule, routing DNS, `mail-capture` or the email module; staging's file calls the module, outputs the address as sensitive, and declares no routing DNS or sending subdomain.
- `bootstrap.test.mjs` (11 new): the full step and its call order; the one-off token's spec, and that no CI token holds either permission; a second run does nothing; only the missing piece is enabled; the apex off refuses before any GitHub write and still deletes the token; a Cloudflare failure part way still deletes the token and records nothing; a changed host or `--rotate staging-mail` re-runs; no host skips; a malformed host refuses before any write; the real adapter's paths, bodies and tokens; the routing DNS answer read as ready only with records and nothing missing.
- `environments.test.sh`: the placeholder filled from the fact; missing, `+x`, another host and capitals each refused without printing the value; asked for in production refused; every wrangler command for mail-capture with `--env production` refused (FU-532).
- `deploy.test.sh`: staging state without a well-formed `mail_capture_address` stops the deploy after the apply, naming the output and not the value. `workers.test.mjs`: mail-capture deploys to staging, production skips it as staging-only, and it is no longer held.
- Full gate run locally before pushing; suites under `unshare -rn`, as CI runs them.

- `mail-preflight.test.mjs` (9): a ready apex passes; every gap is listed in one run; SPF counts; a host outside the apex is refused; a changed MX after the bootstrap fails with "stop"; a run with a gap writes no snapshot; bad arguments exit 2 without reading DNS.
- The deploy suite's stub now lists `mail-capture` among staging's Workers (deployed after Cadence) with a capture address on the stub's staging host; the environments suite's "no Access facts" case also unsets the capture address.
### PR 5: live
- `development/scripts/tests/live/unit/mail-capture.test.mjs` (OPS-0003's fake, which now has a capture store behind staging's Access):
  - The honest world passes every scenario. Held, they report "none deployed" and send nothing.
  - Each of seven misbehaviours fails its own scenario: open without Access, GET answered, any path, any content type, any body, cacheable answers, and a forged assertion widening the take. Access admitting anyone fails both credential scenarios.
  - CI's pair goes only to staging's capture path. A stored link never reaches the output.
  - `reachability.production-routes` targets the held capture Worker.
  - The client returns a captured link that is then redacted in all four outputs. It polls to its deadline with fixed words, and names only the status on a refusal.
- `report.test.mjs` (+2): a value added after `createOutput` is redacted on each output; a short or missing value is refused.
- `runner.test.mjs`: discovery now finds the `mail-capture` component.
- Full gate run locally before pushing; suites also under `unshare -rn`, as CI runs them.

- Review round 1: each form of a captured link (the token as a query value and as a path segment, the path and query, the percent-encoded link) is checked on stdout, stderr, the `::error` line and the summary; a link containing `|` is checked in the summary table; the fake gains a store without `nosniff` and one that ignores `since`, and the production-routes test reads the real deploy lists. Mutations: `linkSecrets` returning only the link fails 6 tests; dropping the `nosniff` check or the empty-list check in `ci-takes-once` now fails 1 each.
### PR 3: the reader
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
- The certs refetch (round 1): two assertions from a rotated key within the interval are refused with one certs fetch; once `CERTS_REFETCH_MS` has passed and the team serves the new set, CI's assertion from the new key is read (injected `now`, counting `fetchCerts`). Removing the interval fails the first; removing the refetch fails the second.
- Full gate run locally before pushing; suites also under `unshare -rn`, as CI runs them.

### PR 2: the store
- `test/domain/accept.test.ts` (local project): accepted mail and From shapes; refused recipients (other, plus tag, local-part case, other domain, subdomain, none); size at and over the bound. Every row from the plan's table and the plan review's note 3 is covered: no field, another server, look-alike authserv-id, `dmarc=fail`/`none`, DKIM pass with DMARC fail, DKIM only, `(dmarc=pass)` in a comment, `x-dmarc=pass`, `dmarc=passed`, two dmarc results, `none`, unbalanced comment, quoted string, a forged Cloudflare pass below a failing top field, and below another server's field. Also covered: From from another domain, subdomain, look-alike suffix, two fields, none, two addresses, a group, a comment, unparseable and empty values; malformed and oversized header blocks; the address config, refused without echoing the value.
- `test/domain/links.test.ts`: staging links kept in order, de-duplicated, bounded, host case. Refused: other host, subdomain, look-alike suffix, http, a port, userinfo (including userinfo hiding another host), scheme-relative, over-long.
- `test/store/store.test.ts` (staging project, real local Durable Object): read once; only `since` onward; full at `MAX_STORED`, adding nothing; the alarm deletes an expired message unread and keeps the newer one; `take` before the alarm returns no expired row; expired rows don't keep the store full; no alarm stays armed when the table is empty.
- `test/store/email.test.ts`: accepted mail leaves only its staging link (plain and multipart). Each refusal names its fixed word, stores nothing, and reads the body only when the envelope passed: wrong recipient, over size, a body bigger than stated, a forged lower pass, another domain, two Froms, no staging link, links only in HTML, a broken header block, a full store. An unconfigured Worker throws before reading.
- Mutations checked: reading the last `Authentication-Results` fails 2 tests, keeping comments fails 1, and dropping the delete in `take` fails 19.
- Full gate run locally before pushing; suites also under `unshare -rn`, as CI runs them.

### PR 1: guards
- `edge/packages/testkit/test/environments.test.ts`: the table's rows now include `mail-capture`; its staging route and template, and empty production and local routes; `NEVER_PRODUCTION`; staging-equals-production checked for rows with no environment limit.
- `development/scripts/tests/environments/environments.test.sh` (+2 security scenarios): the committed mail-capture config passes; a production route or a production placeholder fails `never-production`; the guard fills `{{access-ci-client-id}}` from the fact, and refuses it missing, malformed (no value printed), or asked for in production; CI's client id alone (without team domain and audience) is refused.
- `development/scripts/tests/deploy/unit/workers.test.mjs` (+2): production refuses a never-production Worker on neither list; staging-only or held, it is skipped; in the repo it is held in both environments.
- `development/scripts/tests/deploy/deploy.test.sh`: staging's state fixture carries CI's client id; a staging state with a malformed CI client id stops before any Worker deploys, naming the output and never the value; the client id is masked and printed nowhere else.
- `edge/workers/mail-capture/test/skeleton.test.ts` (local, staging, production projects): every request gets the fixed 404 with `no-store` and `nosniff`.
- Full gate run locally before pushing.

## Deviations from the approved plan
### PR 4: infra
- Email Routing DNS and the Email Sending subdomain are made by the bootstrap, not OpenTofu (D-281, Stephen's Dec 10 choice; the plan's build note 5 anticipated a bootstrap change). `modules/email` is left as it was, unused.
- The rule is in a new `modules/mail-capture`, not an input on `modules/email`: the gate runs `tofu test` for modules only, so a root test (the plan's `infra/roots/staging/tests/mail-capture.tftest.hcl`) would never run (FU-534).
- The plan's FU-532 refusal is done here, since this PR is the one that lets mail-capture deploy.
- The PR builds on PR 5 rather than PR 3, so the runbook it extends exists. Merge order: #97, #98, #99, PR 5, then this.

### PR 5: live
- The story's paths gain `development/live/lib/main.mjs` (passing `addSecret` into the context), `development/live/README.md`, and `development/scripts/tests/live/unit/**` (the fake, runner and report tests).
- The forged-assertion scenario checks that the take gets nothing more than CI's own (200 and an empty list from now), since Access replaces the header before the Worker. The Worker's own refusal of forged assertions is tested in workerd (PR 3).
- FU-461 is marked done here; its Email Routing rule lands with PR 4.

- Plan step 7's switching-on steps (the before-and-after apex MX and SPF check, and that the routing rule appears only on the second staging run) move to PR 4, which brings the infra they describe; FU-536 tells PR 4 to start them with a read-only pre-flight. Found in review round 1.
### PR 3: the reader
- The certs-fetch gate is copied from Cadence's rather than moved to a shared module (the plan left that to the reviewer): about 50 lines, and moving it would touch Cadence's paths in this story.
- Refusals by Access and by identity share one 403 body, so a probe learns nothing about which check failed.

### PR 2: the store
- One var, `MAIL_CAPTURE_ADDRESS`, instead of separate host and sending-domain vars. Step 5 makes staging's host the capture domain, the sending domain and the link host, so the Worker derives all three from the address, which leaves one fewer value to keep consistent. PR 4 fills it from the `mail_capture_address` output.
- Store tests live in the Workers pool (staging project) and the domain tests in the local project, not a Node project: the domain is pure either way, and the pool is the package's only runner.

### PR 1: guards
- `development/scripts/deploy/lib/cli.mjs` and `edge/packages/testkit/test/environments.test.ts` added to the story's paths (passing and masking CI's client id; the route table's own tests).
- `accessFactsFrom` treats CI's client id as optional (the team domain and audience stay both-or-neither), so Cadence's existing staging deploy is unchanged; the deploy itself requires it from staging's state.

- `staging-only.json` doesn't list `mail-capture` (the plan's step 1 said it would): `componentsFor` refuses a Worker on both `held.json` and `staging-only.json`, so PR 1 holds it only. PR 4 must add it to `staging-only.json` in the same change that takes it off `held.json`, or the production deploy refuses (plan review note 1; code review r1 note 1).
- Every staging deploy now needs CI's client id in staging's `access_tokens` output; a state without a well-formed one stops the deploy (fails closed).
- The plan's "PR 1: acceptance 5, security 6" uses the story's old numbering; in the updated story they are acceptance 6 and security 7.

## New dependencies
### PR 4: infra
None.

### PR 5: live
None.

### PR 3: the reader
None from outside the workspace (`@polyphony/counterpoint`, `@polyphony/testkit`).

### PR 2: the store
`postal-mime` 4.2.1: MIT-0, no dependencies, published 2026-11-10 (past pnpm's minimum release age), pinned exactly (D-16). It is the MIME parser Cloudflare's email-handler page names, and the shell uses it only to get the text part, after every header check has passed. The gate's advisories step records 0 advisories for `edge/pnpm-lock.yaml` with it.

### PR 1: guards
None (the skeleton uses the workspace's existing pins; `edge/pnpm-lock.yaml` gains the new workspace member only).

## Blockers
### PR 4: infra
Needs Stephen's merge (deploy and bootstrap change; D-281). After it merges, the runbook's first-time order: record the apex's MX and SPF, run the bootstrap from `main` before the next staging run, compare, then one more staging run makes the rule (FU-531).

### PR 5: live
Merges after PR 3. Independent of PR 4.

### PR 3: the reader
Merges after PR 2, which merges after PR 1 (#97, Stephen's merge for D-280).

### PR 2: the store
Merges after PR 1 (#97), which needs Stephen's merge (D-280). This PR touches no `requirements/`.

### PR 1: guards
Touches `requirements/` (D-280): needs Stephen's merge. Should merge after OVT-0001 (#86), which shares `environments.ts`, `rules.mjs`, the README and the lockfile.

## Follow-ups
### PR 4: infra
FU-530 (FER-0003's side), FU-531 (the rule on the second staging run), FU-534 (root `tofu test` never runs), FU-535 (confirm the routing DNS answer's shape at the first real run). FU-532 closed.

FU-536 done (from PR 5's review).
### PR 5: live
FU-533 (confirm Cloudflare's real `Authentication-Results` is accepted at the first real capture; PR 2 review note 4).

FU-536 (PR 4 writes "Switching it on" with a read-only pre-flight; review round 1).
### PR 3: the reader
None new.

### PR 2: the store
None new.

### PR 1: guards
FU-532 (the deploy guard itself refuses `guard.mjs deploy --env production` for a `NEVER_PRODUCTION` Worker; code review r1 note 2). FU-530 and FU-531 are filed with PR 4.

## Surprises
### PR 4: infra
- The gate's infra step tests modules but never roots, so the staging root's existing `fermata.tftest.hcl` and `tonic.tftest.hcl` don't run anywhere (FU-534).
- The bootstrap's own token is "Create Additional Tokens", so a one-time zone change has to go through a token it mints and deletes; there is no read of Email Routing state without one, which is why a marker variable keeps re-runs from minting it each time.

### PR 5: live
- The live selector is `component:mail-capture`, not the bare name; the staging suite selects by `without-need:workers-dev`, so new components join it without a workflow change.

### PR 3: the reader
- None.

### PR 2: the store
- `env.production` must declare the Durable Object binding too: the environments check requires the same bindings in every environment.
- Every case from the plan's acceptance table passed on the first green run, and the mutations above confirm the tests bite.

### PR 1: guards
- None beyond the deviations above.

## What slowed me down
### PR 4: infra
Finding the exact Email Routing DNS and Email Sending subdomain paths: Cloudflare's docs describe only the dashboard, so the paths come from the pinned provider's binary (5.30.0), and the answer's shape is left to FU-535.

### PR 5: live
Nothing.

### PR 3: the reader
A fresh worktree has no Counterpoint WASM build, so the gate's `edge-wasm` step has to run before the package's own tests can.

### PR 2: the store
Nothing new; the Workers pool's `cloudflare:test` and `cloudflare:workers` types are declared by hand per package (no `@cloudflare/workers-types`), so a Durable Object needs its own small declaration.

### PR 1: guards
Reading three existing guard layers (route table, environments rules, deploy lists) to find where "never production" belongs in each.

## Code review
### Round 1: APPROVE (2026-12-10)
Reviewed PR 1 of 5 (guards) against the approved plan (round 2, #89), its "PR split" row for PR 1, D-280 (PROPOSED) and the story. Only what the plan gives PR 1 was reviewed: the staging-only route row, `NEVER_PRODUCTION`, the `never-production` rule, the deploy refusal, `{{access-ci-client-id}}`, the held skeleton Worker and D-280.

**Checks run** (Node 26.14.0, under `unshare -rn` as CI does): `environments.test.sh` 34/34, `deploy.test.sh` 23/23, `workers.test.mjs` 24/24, testkit 36/36, the mail-capture Worker's tests (local, staging, production projects) 9/9; gate steps backlog, edge-wasm, edge-scripts, edge-typecheck, edge-lint, shellcheck and secrets pass; `backlog-lint.py` clean.

**Mutations:** turning off the `never-production` rule in `rules.mjs` fails `environments.test.sh` (the finding isn't named); dropping the CI client id check in `access-facts.mjs` fails `deploy.test.sh` (the output isn't named). Removing the `componentsFor` refusal fails the new `workers.test.mjs` case.

**Extra checks:**
- Never production: the route row is staging only, so production's routes and template are empty; the environments check refuses routes or placeholders in `env.production`; the deploy refuses production when no list keeps the Worker off. All three are tested.
- Held: `mail-capture` is in `held.json`, and a repo test shows neither environment deploys it.
- No mail content logged: the skeleton has no `email()` handler, keeps nothing, logs nothing, and answers a fixed 404 (no-store, nosniff).
- Nothing touches Cloudflare. `access_tokens.ci.client_id` matches `infra/modules/access`'s `tokens` output (`local.live` always has `ci`).
- Code and tests come to about 330 changed lines (docs, plan and lockfile left out), within the 400 budget. All paths are inside the story's `paths:`. No lint was weakened and no test was skipped. Public-repo rules hold.

**Non-blocking:**
1. The plan says `staging-only.json` "also lists it". It doesn't, because `componentsFor` refuses a Worker that is on both lists. The notes record this under Surprises, but it is a deviation and belongs under Deviations. PR 4 must add `mail-capture` to `staging-only.json` in the same change that takes it off `held.json`. Otherwise the production deploy refuses, which fails closed but stops production.
2. The refusal sits only in the pipeline (`componentsFor`). A direct `guard.mjs deploy --env production` for `mail-capture` would still create a route-less script. Agents never deploy and the plan places the guard in `workers.mjs`, so this is acceptable. A refusal in the guard as well would make "never deployed to production" hold on every path.
3. Every staging deploy now needs CI's client id in staging's state, including deploys that only touch Cadence. That is correct and fail-closed; it is mentioned here only so it isn't a surprise.
4. The plan's "acceptance 5, security 6" for PR 1 uses the old numbering. In the story as amended, these are acceptance 6 and security 7. Acceptance 6's clause "production's live checks show nothing of it answers there" belongs to PR 5 (the `production-routes` target pin), and PR 1 doesn't claim it.

### Round 1 (PR 2): CHANGES (2026-12-10)
Reviewed PR 2 of 5 (the store) as `origin/claude/project-thread-dikb3o-infra-0007-1...HEAD`, against the plan's PR 2 row only: `acceptMail`, `linksIn`, config, the `CaptureStore` Durable Object and `email()`. The heading says `(PR 2)` after the round number because the merge tooling reads a verdict line only when it starts with `Round <n>`, and it takes the last one.

**Checks run** (Node 26.14.0, under `unshare -rn` as CI does): `tools`, then `advisories`, `backlog`, `edge-scripts`, `edge-wasm`, `edge-typecheck`, `edge-lint`, `edge-test` and `secrets` all pass. The mail-capture Worker passes 96/96 across the local, staging and production projects. `environments.test.sh` passes 34/34, the environments check finds nothing, and `backlog-lint.py` is clean.

**Mutations:** 11 tried, 9 caught. Each of these fails at least one test:
- dropping the From domain check (9 fail);
- allowing two From fields;
- allowing two dmarc results;
- doing the envelope check after reading;
- accepting a plus tag;
- matching the link host by suffix;
- dropping the userinfo check;
- removing `MAX_STORED`;
- having `take` ignore `since`.

The two that survive are BLOCKING 1 below and note 1.

**Hostile mail, tried in workerd:** each case either failed closed or kept only the staging link.
- An unterminated multipart: only the staging link was kept.
- Nesting 2,000 multiparts deep, about 118 KB: refused `unreadable` in 13 ms.
- 3,000 parts in about 108 KB: parsed in 37 ms, one link kept.
- 3,000 links to other hosts: only the staging link was kept.
- An unknown charset, UTF-7, a quoted-printable soft break inside a link, bad base64, bare LF line endings, binary garbage and an empty message: all were handled. None stored anything other than a staging link.
- Anything over `MAX_MAIL_BYTES` is refused before it is read. A body larger than its stated size is cut off at the bound.
- Every parse happens after the envelope and header checks. So only mail that DMARC-passes for staging's own domain reaches `postal-mime`.

**Extra checks:**
- **Sender:** mail is refused unless it comes from staging's own address. That needs the topmost `Authentication-Results` from `mx.cloudflare.net` with `dmarc=pass`, and one From with one address on staging's host. The tests cover the plan's whole table and the plan review's note 3.
- **Limits:** the size, link, stored-message and retention bounds hold. One gap is BLOCKING 1.
- **No logging:** there is no `console`, no observability setting and no tail. Refusals are fixed words. The one thrown error names the variable, never its value.
- **postal-mime 4.2.1:** it is pinned exactly in `package.json` and the lockfile, and its integrity matches the registry. It has no dependencies. The gate's npm record and npm's bulk advisory endpoint both show 0 advisories. pnpm's supply-chain policy passes. Its licence is MIT-0. The repo has no JS licence check (cargo-deny is run for advisories and sources only), and MIT-0 is a permissive licence compatible with the repo's.
- **FP split:** `src/domain/*` has no IO and no platform imports. All IO is in `src/shell/*`.
- **Size:** the new code is about 402 lines in `src`, comments included, plus about 28 in config and the manifest. The tests come to 381 lines. That is near the plan's ~450 for code alone, and the size hides nothing.
- **Repo rules:** all paths are inside `paths:`. No lint was weakened and no test was skipped. Public-repo rules hold.

**BLOCKING:**
1. `test/store/store.test.ts:47` ("when the alarm runs, then it is deleted unread") doesn't test the alarm. Its assertion goes through `take`, which sweeps expired rows itself (`src/shell/store.ts:70`). So with `alarm()` reduced to `await this.rearm()`, no expired row is ever deleted at rest, and all 96 tests still pass. That is acceptance 2's "gone after retention, without anyone running anything".
   - Fix: after `runDurableObjectAlarm`, count the rows directly. Either use `runInDurableObject(stub, (_, state) => state.storage.sql.exec("SELECT COUNT(*) AS n FROM captured").one().n)` and expect 1, or add a read-only `size()` method. Then check that the alarm is re-armed for the remaining row.

**Non-blocking:**
1. `readBounded`'s cut-off at `MAX_MAIL_BYTES` (`src/shell/email.ts:39`) is not tested for its own effect. Without it, `acceptEnvelope` still refuses on the real byte length, so the "larger than stated" test passes either way. Only the memory bound is lost. A stream that throws on any read past the bound would pin it.
2. This branch's merge of #97 resolved the notes conflict by dropping PR 1's whole notes, its verdict included. This review puts PR 1's verdict back above. PR 1's "What was built" and the sections after it are still gone, and they will be lost from `main` when this squash-merges after #97. Keep them as a PR 1 section.
3. `env.production` in `wrangler.jsonc` declares the `CAPTURE_STORE` binding and its migration. This is inert, because the deploy refuses production for `mail-capture`. Dropping them would make security 8's "no ... store in production" true of the config too. The production test project doesn't need them.
4. `cloudflareSaysDmarcPass` refuses any quote or backslash, and any part that isn't `method=result`. That is right for the documented format. But it hasn't been checked against a real Cloudflare header, so if Cloudflare ever adds a quoted `reason=`, real mail will be refused (fail closed). PR 5's first live run will show it.
5. The deviation to one `MAIL_CAPTURE_ADDRESS` var is sound. PR 4 must fill exactly that name from `{{mail-capture-address}}`.

### Answers to round 1 (PR 2) (2026-12-10)
- Blocking: the alarm tests now read the table and the alarm directly (`runInDurableObject`, a `SELECT` and `getAlarm()`), not through `take`. After the alarm the newer row remains and the alarm is re-armed for its expiry; a new case has the only message expire, leaving an empty table and no alarm; the empty-table case checks no alarm is left. Mutation: cutting `alarm()` to re-arm only now fails the new case.
- 1: `test/store/bounded.test.ts` tests `readBounded` at the limit across chunks, one byte over, and empty.
- 2: the PR notes are now cumulative (each section has a `### PR n` part, newest first), so PR 1's notes reach main with PR 2's and the later PRs add theirs the same way.
- 3: kept. The environments check's `binding-names` rule requires every environment to declare the same bindings ("binding durable_objects:CAPTURE_STORE is in local, staging but not in production"), so production keeps the declaration. It never deploys there: `NEVER_PRODUCTION`, the environments rule and the deploy refusal, plus FU-532 for the guard.
- 4: noted for PR 5's first live run (the parser fails closed on a format it doesn't know, so a mismatch shows as `not_authenticated`, never as accepted mail).
- 5: noted for PR 4: it fills exactly `MAIL_CAPTURE_ADDRESS`.

### Round 2 (PR 2): APPROVE (2026-12-10)
Re-reviewed PR 2 of 5 (the store) at 552a147, as `origin/claude/project-thread-dikb3o-infra-0007-1...HEAD`, against round 1's blocking finding and notes.

**Checks run** (Node 26.14.0, under `unshare -rn` with loopback brought up, as the gate does): the mail-capture Worker passes 100/100 across the local, staging and production projects. Gate steps `backlog`, `edge-typecheck`, `edge-lint`, `edge-test` and `secrets` pass. The environments check finds nothing, and `backlog-lint.py` is clean.

**Blocking 1 is resolved.** The alarm tests now read the `captured` table and `getAlarm()` directly through `runInDurableObject`, not through `take`. I re-applied the round 1 mutation, which cuts `alarm()` down to `this.schema(); await this.rearm();`. The new case "when the only message expires and the alarm runs" now fails: the expired row is still in the table. The mutation is reverted.

**Notes from round 1:**
1. `readBounded` is now exported and tested in `test/store/bounded.test.ts`. Removing the `size > limit` check fails "one byte more". So does loosening it to `limit + 1`.
2. The notes are cumulative. PR 1's sections (What was built, Why, How it's tested, Deviations, New dependencies, Blockers, Follow-ups, Surprises, What slowed me down) and its round 1 verdict match `origin/...-infra-0007-1` word for word, under `### PR 1` headings.
3. The reason for keeping it holds. I dropped `CAPTURE_STORE` and its migration from `env.production`, and the environments check failed `binding-names` ("in local, staging but not in production"). The rule is general to every Worker, so production has to keep the inert declaration. `NEVER_PRODUCTION`, the `never-production` rule and the deploy refusal still keep it off production.
4. and 5. Recorded for PR 5 and PR 4.

**Non-blocking:**
1. Under the alarm mutation, the first alarm test (`store.test.ts:54`, "deleted unread") still passes. The second `put` already sweeps the expired row, so the alarm isn't what deletes it there. The new case is the real proof. A name such as "the alarm re-arms for the newer message" would describe what that test shows.
2. `bounded.test.ts`'s "every byte is returned in order" checks only the length, and the bytes are all `A`, so order isn't shown. Varying the fill per chunk would show it.

### Round 1 (PR 3): CHANGES (2026-12-10)
Reviewed PR 3 of 5 (the reader) at 330df0a, as `origin/claude/project-thread-dikb3o-infra-0007-2...HEAD`, against the plan's PR 3 row only: `takeRequest` (here `takeHead`/`takeBody`), `takeSince`, `admit`, and step 4's `fetch` with the Access check.

**Checks run** (Node 26.14.0, under `unshare -rn` as CI does, through `check.sh --only`): `backlog`, `edge-wasm`, `edge-scripts`, `edge-typecheck`, `edge-lint`, `edge-test` and `secrets` pass. The mail-capture Worker passes 159/159 across the local, staging and production projects. `backlog-lint.py` is clean.

**Extra checks:**
- **Access JWT:** the Worker verifies `Cf-Access-Jwt-Assertion` itself with Counterpoint's `verifyAccessAssertion`. That function requires `alg` RS256, picks the team key by kid, verifies the signature with Web Crypto, and checks the issuer (team domain), audience, `exp`, `nbf` and `iat`. In workerd, tests refuse each of these: a forgery signed by another key, `alg=none`, an expired assertion, another audience and another issuer.
- **Who reads:** `admit` lets in only a `ServiceToken` whose client id equals CI's exactly. The Owner, the owner token, the agents' token (INFRA-0008) and a prefix look-alike are refused in pure tests. The Owner, the owner token and the agents' token are also refused end to end. All of them get the same `403 {"error":"forbidden"}`.
- **Fail closed:** each of these refuses: a missing or empty header, a bad JWT, a certs fetch that throws (`fetchTeamCerts` also throws on non-2xx and on a redirect), and config that is missing, malformed or an unfilled placeholder. The body is read only after `admit`, and its size is bounded.
- **Reads:** `take` selects and deletes in one `transactionSync`, so a second take is empty (tested). There is one fixed store and no address parameter, so nothing can be enumerated. A `since` older than retention, or more than the allowed skew ahead of now, is refused. Nothing in `src` logs, and answers carry only `receivedAt` and the links.
- **Production:** `env.production` still has no route and no Access vars. `routes.test.ts` runs in the production project and shows a well-formed take getting 403 there.
- **Mutations:** 10 tried, 7 caught. Each of these fails at least one test:
  - `admit` ignoring the client id (5 fail);
  - skipping `admit` (3 fail);
  - a certs failure admitting (1 fails);
  - ignoring the verify result (5 fail);
  - dropping the retention floor (2 fail);
  - allowing extra keys (2 fail);
  - changing the no-config answer (6 fail).

  Three mutations survive. Two of them are BLOCKING 1. The third removes the empty-token check (`access_gate.ts:36`), which is harmless because Counterpoint refuses an empty token anyway.
- **Size:** the code is about 240 added lines in `src`, and 26 of those are `readBounded` moved out of `email.ts`. The tests are about 240 lines. That is within the plan's ~400. All paths are inside `paths:`. No lint was weakened and no test was skipped. Public-repo rules hold.

**BLOCKING:**
1. The certs refetch at `src/shell/access_gate.ts:45-53` is untested in both directions. With the refetch removed (`if (false)`), all 159 tests pass, so a key rotation by Access would lock CI out until the isolate recycles. With the `CERTS_REFETCH_MS` limit removed, all 159 still pass, so each forged assertion with an unknown kid would fetch the certs again (OWASP API4, which the plan cites).
   - Fix: copy Cadence's test (`edge/workers/cadence/test/security.test.ts:195`) into `test/store/reader.test.ts`, with a `fetchCerts` that counts its calls. Two assertions with a rotated key's kid should fetch the certs once.
   - Then add the other direction with an injected `now`: after `CERTS_REFETCH_MS`, once `fetchCerts` returns the rotated key's set, CI's assertion signed by the rotated key gets 200.

**Non-blocking:**
1. `takeHead` runs before the Access check, so a caller without credentials can tell 404 from 405 from 415. Access sits in front, and the answers are fixed words, so this reveals nothing about the store. It matches the plan's order.
2. The empty-token check at `access_gate.ts:36` is redundant with Counterpoint. Keeping it is fine as an early refusal.

### Answers to round 1 (PR 3) (2026-12-10)
- Blocking: `test/store/reader.test.ts` has a new "the certs refetch" group, ported from Cadence's test, with a `fetchCerts` that counts its calls and an injected `now`. Two assertions from a rotated key within the interval get 403 and one certs fetch. With the clock one millisecond short of `CERTS_REFETCH_MS`, still 403 and one fetch; at `CERTS_REFETCH_MS`, with the team serving the rotated set, CI's assertion from the new key gets 200 and the link, after two fetches. Mutations: removing the interval check fails both tests; removing the refetch (`if (false && ...)`) fails the second. 161/161 pass.
- 1: kept, as the plan orders it.
- 2: kept as an early refusal. The "an empty assertion" row already sends an empty header, so the refusal is covered; with the check removed, Counterpoint refuses the same way.


### Round 2 (PR 3): APPROVE (2026-12-10)
Re-reviewed PR 3 of 5 (the reader) at 0656c11, as `origin/claude/project-thread-dikb3o-infra-0007-2...HEAD`, against round 1's blocking finding. The only change since round 1 is the new test group and the answers above.

**Checks run** (Node 26.14.0, under `unshare -rn` with loopback brought up, through `check.sh --only edge-test`): every edge package passes, and the mail-capture Worker passes 161/161 across the local, staging and production projects. `backlog-lint.py` is clean.

**Blocking 1 is resolved.** `test/store/reader.test.ts` has a "certs refetch" group with a counting `fetchCerts` and an injected clock. I applied each mutation to `src/shell/access_gate.ts:46` and reverted it:
- Refetch removed (`if (false && ...)`): "when the interval has passed ... CI's assertion from the new key is read" fails.
- `CERTS_REFETCH_MS` limit removed: both tests in the group fail, because the certs are fetched on every unknown kid.
- Also `>=` loosened to `>`: the second test fails at exactly `CERTS_REFETCH_MS`, so the boundary is pinned too.

**Round 1 notes:** both answers are fine. Non-blocking 1 follows the plan's order. Non-blocking 2 is covered by the "an empty assertion" row.

No new findings. The paths stay inside `paths:`, no lint was weakened and no test was skipped.

### Round 1 (PR 5): CHANGES (2026-12-10)
Reviewed PR 5 of 5 (live) at e6df0cd, as `origin/claude/project-thread-dikb3o-infra-0007-3...HEAD`, against the plan's PR 5 row only: step 6 (client, scenarios, `addSecret`) and step 7 (B21, runbook, FU-461).

**Checks run** (Node 26.14.0, under `unshare -rn` with loopback brought up, as CI does): `live.test.sh` passes 12/12, and its `node --test` of `development/scripts/tests/live/**` passes 86/86. `backlog-lint.py` and `runbook-check.py` are clean. The Worker's code is unchanged from PR 3, so its workerd tests weren't rerun.

**Extra checks:**
- **Runner contract:** each scenario has `id`, `title`, `boundary` B21, `environments` `["staging"]`, `needs` and `run`. `targets` returns `mail-capture` only while it is in `ctx.components.deployed`, and the held case is tested. Requests go through `ctx.http.request`. `withAccess: true` carries CI's pair only to the staging capture path (tested), and `MADE_UP` sends the made-up pair. No detail prints a body.
- **Production:** `reachability.production-routes` covers held and staging-only Workers. With the real lists, its production targets are `cadence, fermata, mail-capture`. A GET on `/_mail-capture` that gets the Worker's JSON refusal fails it.
- **B21** is accurate. The sending domain is staging's host (`config.ts`), as the row and the runbook say. B22 (INFRA-0008) left B21 free.
- **Redactor mutations:** 5 tried.
  - Caught: removing `ctx.addSecret(l)` in the client, `addSecret` as a no-op, and the forged-assertion scenario ignoring the message count.
  - Survived: dropping the `nosniff` check, and dropping the empty-list check in `ci-takes-once`. See non-blocking 1.
  - Leak probes against `createOutput` after `addSecret(link)`: see BLOCKING 1 and 2.
- **Size:** about 150 lines of code (`report.mjs` +18, `main.mjs` +9, `client.mjs` 49, `index.mjs` 75), about 165 lines of tests (the fake +22, `mail-capture.test.mjs` 115, `report.test.mjs` +24, the runner +4) and about 90 lines of docs. That is near the plan's ~270. All paths are inside `paths:`. No lint was weakened, no test was skipped, and the public-repo rules hold.

**BLOCKING:**
1. `development/live/mail-capture/client.mjs:44` registers only the whole link. These forms of the same token all reach stdout unredacted (probed): the token alone (`searchParams.get("code")`), the path and query (`/sign-in/complete?code=...`), and `encodeURIComponent(link)`. FER-0003's replay will open the link and handle its parts, for example in a redirect `Location`, an error naming the path, or a `?next=` value.
   - Fix: for each link, also `addSecret` its `pathname + search`, every query value and path segment of 16 characters or more, and `encodeURIComponent(link)`.
   - Test: in `mail-capture.test.mjs`, check each form on stdout, stderr, the `::error` line and the summary.
2. `development/live/lib/report.mjs` `results()`: `cell()` escapes `|` to `\|` before `summary()` redacts. A captured link that contains `|` therefore leaks in the step summary (probed). `linksIn` keeps such a link, and `URL.href` doesn't encode `|`.
   - Fix: redact before `cell()`, for example `cell(redact(r.detail))` and the same for the title.
   - Test: add a report test with a `|` link.
3. The plan's step 7, which the PR 5 row carries, puts these in this PR's runbook: the before-and-after apex MX and SPF check, and "the rule appears only on the second staging run; drift shows it pending until then". `development/runbooks/staging-mail-capture.md:30-32` defers them to PR 4, and the notes don't record that as a deviation. The runbook also has no pre-flight for those human steps (AGENTS.md, Habits). There are two acceptable fixes:
   - Write "Switching it on" now. Start with a read-only pre-flight that prints every gap in one list: FU-135 done; the apex MX and SPF recorded from public DNS (`dig`); Workers Paid (E2); the deploy token's permissions (plan review change 5). Then add the before-and-after check and the second-run and drift note, with no dashboard step.
   - Or record the deviation under "Deviations from the approved plan" and file an FU that tells PR 4 to carry exactly that, with the pre-flight.

**Non-blocking:**
1. Add fake misbehaviours for an answer without `nosniff` and a store that returns messages from now. Today removing either check in `index.mjs` (`ci-takes-once`) leaves every test green.
2. The production-routes pin test builds the held list by hand. Use `repoComponentsFor(REPO, "production")`, so it follows the real lists.
3. For PR 4: `staging-only.json` doesn't list `mail-capture`, although plan step 1 says it does. When PR 4 takes it out of `held.json`, `repoComponentsFor(production)` will throw (the `NEVER_PRODUCTION` guard), and the production live checks will stop with it. So add it to `staging-only.json` in PR 4.

### Answers to round 1 (PR 5) (2026-12-10)
- Blocking 1: `linkSecrets(link)` in `client.mjs` gives every form of a link: the link, `encodeURIComponent` and `encodeURI` of it, its path and query, and each path segment, query value or fragment of 16 characters or more (raw, decoded and encoded). The client registers each with `addSecret`. Each form is tested on all four outputs, for a query token and a path token.
- Blocking 2: `results()` redacts the title and detail before `cell()` escapes `|`. A report test uses a link containing `|`.
- Blocking 3: recorded as a deviation; FU-536 tells PR 4 to write "Switching it on" with a read-only pre-flight first, then the before-and-after check and the second-run note. The runbook points at FU-536.
- Non-blocking 1: the fake gains `capture-sniffable` and `capture-ignores-since`; each fails `ci-takes-once`.
- Non-blocking 2: the production-routes test uses `repoComponentsFor(REPO, "production")`.
- Non-blocking 3: PR 4 adds `mail-capture` to `staging-only.json` as it leaves `held.json`.
### Round 2 (PR 5): APPROVE (2026-12-10)
Re-reviewed PR 5 of 5 (live) at 3151d1a, as `origin/claude/project-thread-dikb3o-infra-0007-3...HEAD`, against round 1's blocking findings and notes.

**Checks run** (Node 26.14.0, under `unshare -rn` with loopback brought up): `live.test.sh` passes 12/12, and `node --test` of `development/scripts/tests/live/**` passes 96/96. `backlog-lint.py` and `runbook-check.py` are clean. Paths stay inside `paths:`, no lint was weakened, no test was skipped, and the public-repo rules hold.

**Blocking 1 is resolved.** I re-ran my own probes against `createOutput` after registering `linkSecrets(link)`, on stdout, stderr, the `::error` line and the summary. The links had a query token, a path token, a token containing `|`, a fragment token, a `+` value and a percent-encoded value. Each was checked in these forms: the bare token, its decoded form, the path and query, `encodeURIComponent` and `encodeURI` of the link, the whole link, and a `?next=` of the encoded path and query. Nothing leaked. Registering only the whole link fails 6 tests, and registering after the return fails 7.

**Blocking 2 is resolved.** Reverting to `cell(r.detail)` fails the new `|` report test.

**Blocking 3 is resolved.** The deviation is recorded under PR 5. FU-536 tells PR 4 to start with a read-only pre-flight, then add the before-and-after check and the second-run note, and the runbook points at it.

**Notes from round 1:** dropping the `nosniff` check now fails 1 test, and dropping the empty-list check fails 2. The production-routes test reads `repoComponentsFor(REPO, "production")`.

**Non-blocking:**
1. Three branches of `linkSecrets` survive mutation: the decoded `searchParams` loop, the raw query-value loop and the fragment. My probes show each matters. A `+` value leaks decoded, a `%7E` value or a fragment token leaks raw. Add three `FORMS` rows covering a fragment token, a `+` value and a percent-encoded value, here or in FER-0003. The path-and-query and encoded-link forms are redundant with the token, so removing them leaks nothing.
2. A token shorter than 16 characters is redacted only inside the longer forms. FER-0003 should keep its link tokens well above that.

### After round 2 (PR 5) (2026-12-10)
- Non-blocking: three more redaction rows, one each for the fragment, a query value as written (still percent-encoded) and a query value as the URL parser decodes it (`+` as a space). Removing any one of those three parts of `linkSecrets` now fails its row.
- CI fix: `suites (1)` failed on the runner's deadline test (`given a scenario that outlives the suite's deadline`, about 1 run in 5 locally, and on #101 and #103 in CI). Root cause in `development/live/lib/runner.mjs`: the deadline timer can fire a millisecond before `Date.now()` reaches the end, so the next scenario's `now() >= end` check let it run. The runner now marks the suite cut off once a scenario times out. A new test with a clock that never moves fails without the fix; the old test passed 15 of 15 after it. The story's paths gain `runner.mjs`.

### Round 1 (PR 4): CHANGES (2026-12-10)
Reviewed PR 4 of 5 (infra) at 5e8b329, as `origin/claude/project-thread-dikb3o-infra-0007-5...HEAD`, against the plan's PR 4 row and build note 5, FU-532 and FU-536, and D-281.

**Checks run** (Node 26.14.0, under `unshare -rn`; this container has no `ip`, so loopback stayed down): bootstrap 4/4, deploy 23/23, environments 34/34, infra 39/39, repo-settings 4/4, self-hosting 3/3. `node --test` of the live, infra, deploy and bootstrap unit tests passed 399/399. `check.sh --only infra` passes: static checks, fmt, init and validate of all three roots, and every module's `tofu test`, including `mail-capture` 5/5. `live.test.sh` passes 12/12 with loopback; under `unshare -rn` only its loopback-proxy scenario fails, for lack of loopback. `backlog-lint.py` and `runbook-check.py` are clean. All paths are inside `paths:`. No lint was weakened, no test was skipped, and no secrets, account ids or real addresses were added. Nothing applies to Cloudflare.

**Holds:** CI's tokens gain nothing. A test pins that no `tokenSpecs()` entry holds Zone Settings Write or Email Sending Write. The one-off token is deleted on every path, and moving the delete out of `finally` fails a test. The apex refusal comes before any GitHub write. A re-run skips the step, and `--rotate staging-mail` re-checks it. The rule is a single literal match on staging only, the module refuses production and any other Worker, static checks refuse the module outside staging, and the production root and plan are unchanged. `mail-capture` is in `staging-only.json` only, and production-routes still targets it with the real lists. The capture address is filled only on staging's exact host.

**Blocking:**
1. `development/scripts/tests/environments/environments.test.sh:589` and `:628`: the two new scenarios, FU-532's production refusal and the `{{mail-capture-address}}` fill, are defined but not in `scenarios=(` (line 1066), so they never run. Removing the guard's FU-532 refusal (`guard.mjs:206`) or the host check in `isCaptureAddress` leaves the suite green at 34/34. Both pass, and both catch those mutations, when named explicitly. Fix: add both names to the list.
2. `development/scripts/infra/lib/mail-preflight.mjs:58`: no test covers the SPF half of the before-and-after check. With `"spf"` dropped from the loop, every test still passes, so an apex SPF change that keeps Cloudflare's include would not stop the chain without anything failing. Fix: add a test where SPF changes after the bootstrap (for example, an extra `include:`), and assert exit 1 and "SPF changed ... stop".

**Non-blocking:**
1. The pre-flight reads through the system resolver, so the after-check can see cached answers from before a change. Query the zone's authoritative nameservers (`dns.Resolver#setServers`), or have the runbook say to wait one TTL.
2. These are untested: the leftover-token delete (`bootstrap.mjs:97`), `mask(mailCaptureAddress)` in `cli.mjs`, `parts.length !== 2` in `access-facts.mjs` (the guard re-checks it), and the `scope === "zone"` test in the pre-flight.
3. The mail step writes to Cloudflare before `prepareSubjectPeppers`, so bootstrap.md step 1's "a refusal there changes nothing at all" no longer holds. The step is idempotent, so either reword that line or move the step after the pepper planning.
4. From merge until the bootstrap runs, drift reports `POLYPHONY_STAGING_MAIL_HOST` as missing. Say so in the runbook's first-time order.
5. If `deleteToken` throws in `finally`, it hides the original error.
6. `development/scripts/tests/live/unit/mail-capture.test.mjs:80` still says "held".
7. This predates the PR: the staging deploy token's zone-wide Email Routing Rules Write could change the apex's routing rules on the shared zone. This PR doesn't widen it, but it deserves a threat-model line.

**Size:** 445 lines of code, 437 of tests and 118 of docs, against about 210 planned. D-281's bootstrap step and FU-536's pre-flight justify the difference.

### Answers to round 1 (PR 4) (2026-12-10)
- Blocking 1: both scenarios (the FU-532 production refusal and the capture-address fill) are now in `environments.test.sh`'s `scenarios=(` list; both pass.
- Blocking 2: `mail-preflight.test.mjs` has an SPF-changed-after-bootstrap case (exit 1, "stop").
- Non-blocking, done: the runbook says to wait one TTL before the after check, and that drift reports `POLYPHONY_STAGING_MAIL_HOST` until the bootstrap runs; `bootstrap.md` step 1 names the mail step as the one exception to "a refusal changes nothing"; a failed token delete no longer hides the first failure (it logs that the next run deletes the token, tested); the leftover-token delete is tested; the pre-flight's zone-scope check is tested; the production-routes test title says staging-only; the threat model's B21 row records the zone-wide Email Routing Rules Write as accepted under D-47.
- Non-blocking, not done: the pre-flight reads the resolver's answer rather than the authoritative nameservers (the TTL wait covers it); the cli.mjs mask and the access-facts parts check stay covered only by the deploy suite's end-to-end masks.

### Round 2 (PR 4): APPROVE (2026-12-10)
Re-reviewed PR 4 of 5 (infra) at d9cb21a, as `origin/claude/project-thread-dikb3o-infra-0007-5...HEAD`, against round 1's blocking findings and notes.

**Checks run** (Node 26.14.0, under `unshare -rn`): environments 36/36, bootstrap 4/4, deploy 23/23, and `node --test` of the infra, live and bootstrap unit tests 302/302. `backlog-lint.py` and `runbook-check.py` are clean. The fix commit's files are all inside `paths:`. No lint was weakened, no test was skipped, and no secrets, ids or addresses were added. Every mutation below was reverted, and the tree is clean.

**Blocking 1 is resolved.** Both scenarios are now in `scenarios=(`. Removing the guard's FU-532 production refusal (`guard.mjs:205`) fails 1 scenario ("the guard ran: deploy --env production"). Dropping the host comparison in `isCaptureAddress` (`rules.mjs:139`) fails 1 ("the guard ran: deploy --env staging").

**Blocking 2 is resolved.** Dropping `"spf"` from the loop at `mail-preflight.mjs:58` fails the new SPF-changed-after-bootstrap test.

**Notes from round 1:**
- The `finally` change is correct. A failed delete after an earlier failure is logged and the first error is re-thrown, and always re-throwing the delete error fails the new test.
- The leftover-token delete is now tested: removing it fails 1.
- The zone-scope check is tested: dropping `p.scope === "zone"` fails 1.
- The runbook TTL wait, the drift note, bootstrap.md step 1's exception, the live test title and B21's accepted-risk line are all fine.

**The two declined items:**
- The resolver: accepting it is fine. The after check is an Owner step, and the runbook now says to wait one TTL.
- The mask and parts check: also acceptable, but the stated reason is wrong. Removing `mask(r.value.mailCaptureAddress)` (`cli.mjs:75`) leaves the deploy suite at 23/23, so the end-to-end masks don't cover it. The capture address is a staging-only routing address, and DMARC plus the From check stop planted mail, so a leak would let someone send junk to the capture address but would expose no secret. That makes it non-blocking.

**Non-blocking:**
1. Add a deploy-suite assertion that the capture address is masked, for example by checking the `::add-mask::` line, as is already done for CI's client id.
2. A delete failure on the success path isn't tested. Swallowing it there leaves every test green, yet the bootstrap would record the host and log "the one-off token is deleted", and the re-run skip means nothing would clean it up before it expires. Add a test that a delete failure after a clean run rejects and records nothing.
