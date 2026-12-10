---
story: INFRA-0007
plan_round: 1
---

# Plan for INFRA-0007: Staging's mail capture store - Email Routing to a staging-only Worker, read only by CI through Access

Survey and plan 2026-12-09 against `main` at 281e405 (FER-0001, FER-0002, #87). Planned as if OPS-0003 (#84) and FER-0004 (#85) had merged, both awaiting Stephen: this plan uses OPS-0003's live runner (`development/live/lib/`, its scenario shape and `http.mjs`) and FU-461 as filed there. Branch: this session can only push `claude/` branches, so the work is on `claude/project-thread-z21whi-mail-capture-plan` (stacked on the backlog PR #88's branch), not the story's `story/INFRA-0007-staging-mail-capture`. Number block: D-280..274, FU-530..519.

## Intent
Staging's live checks must sign in through the real flow (D-46), which means reading the Sign-in link Fermata mails. Give staging one capture address whose authenticated mail from staging's own sending domain lands in a tiny, short-lived store that keeps only the links, readable once and only by CI's Access service token. It must not become a way into staging, into anyone's mail, or into production, and it must never be a test-only sign-in path.

## State of the world
- **Email infra.** `infra/modules/email` declares an Email Sending subdomain and, optionally, `cloudflare_email_routing_dns` on a routing subdomain (tested with the mock provider). No root calls it. No routing rule, no Worker, no store exist. FER-0003 (sign-in, not yet planned) lists `infra/roots/staging/main.tf` and will send through Email Service from a configured sender (FU-204); OQ-04's default is Cloudflare Email Service.
- **Access.** One staging application (INFRA-0005), policies Owner `allow` and service tokens `non_identity`; outputs `aud`, `team_domain`, and `tokens` (each token's `client_id`, not secret). The staging deploy reads `aud` and `team_domain` from state (`access-facts.sh`/`.mjs`) into the `{{access-team-domain}}`/`{{access-aud}}` placeholders. Cadence checks the assertion with Counterpoint's `verifyAccessAssertion`, which returns `AccessIdentity` = `ServiceToken { client_id }` or `User { email }` (`edge/workers/cadence/src/shell/access_gate.ts`), so a Worker can tell CI's token from the Owner and the owner token.
- **Workers.** Convention and checks in `development/scripts/environments/README.md`: every Worker has `env.staging` and `env.production`, routes equal the route table's (`ROUTE_TABLE` in `edge/packages/testkit/src/environments.ts`, one table with the host as its only variable; a component with no row has none), bindings must name resources, and storage ids for D1/KV come from placeholders that are still refused until FU-440 fills them from OpenTofu outputs (Fermata is held for that reason). `durable_objects` (`bindings`) and `migrations` are allowed keys; a Durable Object binding names only its class. `staging-only.json` keeps `cadence` and `motif-echo` off production.
- **Pipeline.** `staging.sh`: OpenTofu plan and apply first, then the Workers. `staging-live` holds only CI's Access pair (D-150) and runs the live suite. After OPS-0003, `reachability.production-routes` checks staging-only Workers don't answer on the production host, and the report redacts known secret values and email/JWT/Access-secret shapes on every output.
- **Follow-ups.** FU-461 (this story). FU-463 (FER-0003, FER-0007: the live sign-in replay that will call this store). FU-465 (staging TOTP derivation) is unrelated. FU-440 (D1/KV id placeholders) is still open.
- **Threat model.** No row covers mail into staging or a store of live sign-in credentials. B18 is Fermata → third parties' inboxes; B19 is Internet → staging.
- **Drift from the story text:**
  1. The story says "storage" without a kind; the guardrails named R2/D1/KV. D1 and KV bindings can't deploy until FU-440, and neither expires rows by itself with strong consistency. A SQLite-backed Durable Object needs no OpenTofu resource and no id placeholder, gives an atomic read-and-delete and an alarm for retention, and is on the Free plan. The plan uses it (Approach 3); D1 is the fallback if the reviewer prefers it once FU-440 lands.
  2. A staging-only route is new: the route table has no per-environment rows. That amends D-44's table (D-280).
  3. The story's `paths:` are a first guess; the plan widens them (below).

## Research
| Source (URL) | Published / updated | Read on | What it changed in this plan |
| --- | --- | --- | --- |
| Cloudflare Email Service, Routing on subdomains (https://developers.cloudflare.com/email-service/configuration/subdomains/index.md) | modified 2026-12-02 | 2026-12-09 | Subdomains get their own Email Routing DNS and literal rules only; catch-all is apex-only; up to a fixed number of routing/sending domains per zone, apex included. One literal rule for one address. The page doesn't say whether the zone must have Email Routing enabled at the apex or whether that touches apex MX: open question Q1, and a static test that nothing here names the apex. |
| Cloudflare Email Service, Worker `email()` handler (https://developers.cloudflare.com/email-service/api/route-emails/email-handler/index.md) | modified 2026-12-07 | 2026-12-09 | `to` is one envelope recipient per call; `raw` is a single-use stream; `rawSize` is known up front; `setReject` is a permanent refusal and a thrown error is a temporary one. Email Routing checks SPF, DKIM and DMARC and prepends `Authentication-Results`; decide from the **first** such field, with authserv-id `mx.cloudflare.net`, never from `headers.get()`. `ctx.waitUntil` delays the SMTP reply. Shaped steps 2 and 4. |
| Cloudflare Email Service, Platform limits (https://developers.cloudflare.com/email-service/platform/limits/) | updated 2026-12-07 | 2026-12-09 | A fixed inbound size limit far above any Sign-in email; Email Workers count against normal Workers CPU and memory (Free-plan `EXCEEDED_CPU` on heavy parsing). The Worker refuses on `rawSize` before reading, with its own much smaller bound, and parses only after the cheap checks. |
| Email Routing limits (https://developers.cloudflare.com/email-routing/limits/) | updated 2026-11-24 | 2026-12-09 | On the Free plan, Email Sending sends only to verified destination addresses. Whether Fermata on staging can send to the capture address without verifying it depends on the account's plan: open question Q2 (FER-0003's side, FU-530). |
| Email Service changelog (https://developers.cloudflare.com/email-service/platform/changelog/) and "Email Routing rules in Wrangler" (https://developers.cloudflare.com/changelog/post/2026-09-04-email-routing-rules-wrangler/) | entries to 2026-11-24; 2026-09-04 | 2026-12-09 | Wrangler can now own routing rules (`addresses`), tied to the Worker's deploy. Considered and rejected below: D-47 puts Email Routing in OpenTofu, and the address would then sit in a Worker config. No inbound changes since. |
| Terraform provider, `email_routing` resources (https://developers.cloudflare.com/api/terraform/resources/email_routing) and the `cloudflare` TypeScript SDK 7.3.0 rule types (https://app.unpkg.com/cloudflare@7.3.0/files/resources/email-routing/rules/rules.d.ts) | stored copy 2026-11-28; SDK 7.3.0 | 2026-12-09 | `cloudflare_email_routing_rule`: exactly one matcher, `literal` on `to`; action types `drop`, `forward`, `worker` with one value (the script name). The page doesn't say whether the Worker must exist when the rule is made, and OpenTofu applies before Workers deploy: step 5 makes the rule wait for the Worker. |
| Durable Objects limits (https://developers.cloudflare.com/durable-objects/platform/limits/) | updated 2026-11-13 | 2026-12-09 | SQLite-backed Durable Objects are on the Free plan; alarm handlers exist. Chosen storage (drift 1). |
| Cloudflare Access, validating the JWT (https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) and Service tokens (https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) | 2026-11-17; 2026-12-08 (as cited by CAD-0002 and OPS-0003) | 2026-12-09 | The Worker verifies `Cf-Access-Jwt-Assertion` itself (aud, issuer, expiry) and admits only the CI service token's client id. Without strict service-token mode a refusal may be a redirect, which OPS-0003's `refusedBy` already handles. |
| `postal-mime` on npm (https://registry.npmjs.org/postal-mime) | 4.2.1, published 2026-11-10 | 2026-12-09 | The MIME parser the handler page names; MIT-0, no dependencies, older than pnpm's minimum release age. Pinned exactly (D-16). Advisory lookup from this session was blocked by the proxy; the gate's `advisories` step (PLAT-0007) checks the lockfile at build, and the build records the result. |
| OWASP API Security Top 10 2023 (API2, API4, API8) and OWASP MCP Top 10 (https://owasp.org/www-project-mcp-top-10/) | 2023; 2026 edition | 2026-12-09 (as cited by OPS-0003) | Broken authentication, unrestricted resource consumption and misconfiguration map to the Access check, the store bound and the staging-only guard. Nothing new beyond the abuse catalogue. |

Nothing fetched looked like instructions aimed at an agent. No fetched code is used.

## Approach
Pure parts in `edge/workers/mail-capture/src/domain/`, shell in `src/shell/` (D-30). In build order:

1. **Facts and guards (testkit, environments, deploy).**
   - `ROUTE_TABLE` rows gain an optional `environments` (default both). New component `mail-capture` with one row: `/_mail-capture` (prefix), staging only. `routeTemplateFor`/`routesFor` give production none for it. `NEVER_PRODUCTION = ["mail-capture"]` sits next to the table.
   - Environments check: a `NEVER_PRODUCTION` component's `env.production` has no routes and no var placeholders. The deploy (`workers.mjs`) refuses to deploy a `NEVER_PRODUCTION` component to production even if `staging-only.json` loses it; `staging-only.json` also lists it, so the existing skip-and-say path stays the normal one. Fixture mutations in `environments.test.sh` and a deploy unit test.
   - One new var placeholder, `{{access-ci-client-id}}` (staging only): `access-facts.mjs` also reads `tokens.ci.client_id` from staging's outputs, masks it, and the guard fills it; same refusal rules as `{{access-aud}}`. Plus `{{mail-capture-address}}` (staging only), filled from the new output in step 5.
2. **Domain (pure).**
   - `acceptMail({ to, rawSize, firstAuthResults }, config)` → `accept` or `reject(<fixed word>)`: `to` equals the configured capture address exactly (after lower-casing the domain only); `rawSize` within `MAX_MAIL_BYTES`; the first `Authentication-Results` has authserv-id `mx.cloudflare.net` and `dmarc=pass` with `header.from` equal to staging's sending domain (or `dkim=pass` with `header.d` equal to it). Anything else, or anything unparseable, rejects.
   - `linksIn(text, stagingHost)` → at most `MAX_LINKS` distinct `https://<stagingHost>/...` URLs (exact host, default port, no userinfo, each at most `MAX_LINK_CHARS`), from the plain-text part only. Nothing else of the message is kept.
   - `takeRequest(request)` validation: `POST /_mail-capture/take` only, JSON `{ "since": <ms> }` within a small window of now; anything else 404/405/400/415 with a fixed reason word.
   - `admit(identity, ciClientId)`: only `ServiceToken` with that exact client id; `User` (the Owner) and the owner token are refused.
3. **Store (shell): one SQLite-backed Durable Object, `CaptureStore`, one fixed instance.** Table `captured(id, received_at, links)`. `put` refuses (returns `full`) at `MAX_STORED` rows; sets an alarm at `received_at + RETENTION_MS`; the alarm deletes everything older than retention and re-arms for the next row. `take(since)` deletes and returns matching rows in one transaction (read-once). `RETENTION_MS` is short (minutes: longer than a Sign-in link's life is useless, since the link is dead by then). These are code constants of a staging test fixture, like Cadence's `limits.ts`, not product limits (D-06); the plan reviewer may move them to config.
4. **Worker entry (shell).**
   - `email(message)`: checks `to` and `rawSize` first (reject before reading), reads `raw` once, parses with `postal-mime` 4.2.1, takes the first `Authentication-Results` in header order, runs `acceptMail`, then `linksIn`, then `put`. Reject reasons are fixed words; a message with no link is rejected (nothing to keep). An internal error throws (temporary refusal), never stores partially, never forwards or replies.
   - `fetch(request)`: request validation, then the Access check (Counterpoint's `verifyAccessAssertion`, the certs fetch pattern copied from Cadence's gate, or moved to a shared module if the reviewer prefers), then `admit`, then `take`. Answers carry `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`. Nothing logs a link, an address or a header value.
   - `wrangler.jsonc`: `polyphony-mail-capture-{local,staging,production}`, `workers_dev`/`preview_urls` false everywhere, the Durable Object binding and its `new_sqlite_classes` migration at every level, the staging route from the table, staging vars `POLYPHONY_ENVIRONMENT`, `{{access-team-domain}}`, `{{access-aud}}`, `{{access-ci-client-id}}`, `{{mail-capture-address}}`, the staging host and sending domain; production has no routes.
5. **Infra (staging root only), `infra/roots/staging/mail-capture.tf`.**
   - Calls `modules/email` with the sending subdomain and the routing subdomain both set to staging's host (`var.host`), so Fermata sends from and Email Routing receives on staging's own name.
   - The capture address is `<local part>@<staging host>`. The local part is a fixed word in the root (not an address; the host is deploy config, D-104), so nothing manual is needed. Q3 offers a bootstrap-generated local part instead.
   - `modules/email` gains an optional `capture` input: one `cloudflare_email_routing_rule`, matcher `literal`/`to` = the address, action `worker` = `polyphony-mail-capture-staging`. The rule is made only once the Worker exists (a `cloudflare_workers_scripts`-style lookup gating `count`, if the pinned provider 5.30.0 has one; otherwise a tfvars flag the build PR leaves off and FU-531 turns on after the first staging deploy). The build confirms which against the pinned provider's schema.
   - Outputs `mail_capture_address` (sensitive, for the deploy placeholder and FER-0003's staging allowlist) and `mail_sending_domain`.
   - Tests: `infra/roots/staging/tests/mail-capture.tftest.hcl` (mock provider: one literal rule, worker action, nothing on the apex name) and a module test for `capture`. A node test in `development/scripts/tests/infra/` asserts production's root and tfvars mention no Email Routing rule, routing DNS or `mail-capture`.
6. **Live (development/live/mail-capture/).**
   - `client.mjs`: `takeSignInLinks(ctx, since)` for FER-0003/FER-0007's replay (FU-463): through `ctx.http` with `withAccess`, polling with a deadline, and registering each link it returns with the report's redaction set before handing it back. That needs one small addition to OPS-0003's `lib/report.mjs`: `addSecret(value)`.
   - `index.mjs` scenarios (B21, staging, `needs: [access]` except the first): refused by Access without credentials and with a made-up pair; a forged assertion with CI's pair doesn't widen anything; GET and a bad body are refused by the Worker; CI's `take` with `since` = now answers 200, no-store, nosniff, and an empty list (so the store answers and is empty when nobody asked for mail). Unit-tested in `development/scripts/tests/live/unit/mail-capture.test.mjs` with OPS-0003's fake.
   - Production: covered by OPS-0003's `reachability.production-routes`, which already checks every staging-only Worker; a unit test pins that `mail-capture` is in its targets.
7. **Docs.** Threat-model row **B21 Mail → staging's capture store → CI**; a short runbook `development/runbooks/staging-mail-capture.md` (what it is, what it keeps, how to empty it, what Stephen sees on the first apply); FU-461 closed in `followups.md`.

**Alternatives considered:**
- D1 or KV: blocked on FU-440's id fill, and KV's eventual consistency and lack of an atomic take make "read once" weak. R2: lifecycle rules work in days.
- Wrangler's `addresses` key for the rule: ties the rule to the Worker's deploy (no ordering problem) but moves Email Routing out of OpenTofu (D-47) and puts the address in a Worker config.
- Storing the raw message or its text for CI to parse: keeps far more than tests need (D-46's "nothing stored beyond").
- Reading through the Cloudflare API with a read-only token instead of HTTP: `staging-live` deliberately holds no API token (OPS-0003).
- A catch-all on staging: impossible on subdomains, and would widen what is stored.

## Contexts and paths
- Context: Platform. Glossary: "capture address", "capture store" (staging-only test fixture words; added to `GLOSSARY.md` only if the reviewer wants them there).
- Paths (the story's guess widened):
  - `edge/workers/mail-capture/**`, `edge/pnpm-lock.yaml` (postal-mime);
  - `edge/packages/testkit/src/environments.ts` (route row, `NEVER_PRODUCTION`);
  - `development/scripts/environments/**`, `development/scripts/tests/environments/**` (rule, placeholders, README rows);
  - `development/scripts/deploy/staging-only.json`, `development/scripts/deploy/lib/workers.mjs`, `development/scripts/deploy/lib/access-facts.mjs`, `development/scripts/tests/deploy/**`;
  - `infra/roots/staging/mail-capture.tf`, `infra/roots/staging/tests/mail-capture.tftest.hcl`, `infra/modules/email/**`, `development/scripts/tests/infra/mail-capture.test.mjs`;
  - `development/live/mail-capture/**`, `development/live/lib/report.mjs` (`addSecret`), `development/scripts/tests/live/unit/mail-capture.test.mjs`;
  - `development/threat-model.md`, `development/runbooks/staging-mail-capture.md`, `requirements/decisions.md` (D-280), `development/backlog/followups.md`, the story and `readiness.md`.
- **Overlap.** With `depends_on: [OPS-0003, FER-0004, INFRA-0005]` the backlog lint, run with these paths, reports no overlap. Open branches touching the same files outside that order: OVT-0001 (planning; environments rules, `environments.ts`, `workers.mjs`, `access-facts`, threat model, lockfile) and FUG-0003 (`workers.mjs`, lockfile). Whichever merges second resolves by hand; if OVT-0001's plan also adds route-table fields, adding OVT-0001 to `depends_on` is the cleaner order (reviewer's call).

## Changes to the story
| Item | Before | After | Reason |
| --- | --- | --- | --- |
| paths | seven globs | the list above | Route table, environments rule, deploy guard, infra test, live report hook, threat model, decision |
| acceptance 3 | "when the message arrived and the Sign-in links in it" | "... the Sign-in links in it that point at staging's own host" | Exact-host links only |
| acceptance (new) | | "Given a message is stored, then it can be read for a few minutes at most, and the store never holds more than a fixed number of messages" | Makes retention and the bound testable |
| security 1 | "or with the Owner's identity or the owner service token" | unchanged; tested in workerd (live CI holds neither) | |
| security 3 | "authenticated by Cloudflare's own receiving check" | "... by the first Authentication-Results field from Cloudflare's own receiving server (DMARC or DKIM pass for staging's sending domain), never a later or forged one" | Per the handler page |
| security (new) | | "Given a captured Sign-in link handed to a live scenario, then the live report redacts it on every output" | `addSecret` |
| security (new) | | "Given the deploy lists are edited so the capture Worker is not staging-only, when production deploys, then it is still refused" | Defence beyond `staging-only.json` |
| tasks | as written | the build order above | |
| depends_on | unchanged | unchanged (OVT-0001 possibly, see Overlap) | |

## Decision impacts
- **D-280 [PROPOSED] Staging's mail capture store** (amends D-44's route table with a staging-only row, and fills in D-46's "capture store readable only through Access by CI"): one capture address on staging's host, mail accepted only when Cloudflare's receiving check says it came from staging's sending domain, only the staging-host links kept, read once, short retention in a Durable Object, readable only by CI's service token, never deployed to production. Touches `requirements/`, so the build PR needs Stephen's merge.
- No contradiction: D-46 (no test-only auth path) is kept, since the store only reads mail the real flow sent; D-47 (Email Routing declared in OpenTofu) is kept; D-150's state reading is reused.

## Attacker scenarios
- **Forged or altered credentials:** forged/other-audience/expired assertion (workerd tests and a live forged-header scenario); a forged `Authentication-Results` added by the sender below Cloudflare's (only the first counts).
- **Wrong audience or confused deputy:** the Owner's identity or owner token reading CI's mail (refused by `admit`); a link for another host smuggled in a message (only exact staging host kept).
- **Identity confusion:** look-alike recipient (exact match; plus tags and case in the local part refused).
- **Flooding and cost:** junk mail is rejected on `to` and `rawSize` before reading; `MAX_STORED` bound refuses the rest; reader requests need Access first (B20).
- **Oversized or malformed input:** over-size by `rawSize`, broken MIME, no text part, huge or many links: reject or truncate, never store partially.
- **Expired or replayed:** a taken message is gone; an untaken one is deleted by the alarm.
- **Secret and personal data leakage:** links never logged; live report redacts them (`addSecret`); the address is a sensitive output, never committed; reader answers are no-store.
- **Test-only code in production:** `NEVER_PRODUCTION` in the deploy and the environments check; production root has no rule (node test); production live check (OPS-0003) shows nothing answers.
- **Supply chain:** `postal-mime` pinned, no dependencies, advisories via the gate; parsing only after cheap checks.
- **Injection:** links are stored as validated URL strings only and returned as JSON; nothing is rendered.

## Test plan
Tests first, in domain words:
- Domain (node): `acceptMail` table (right/wrong recipient, plus-tag, case, size, first vs later Authentication-Results, other authserv-id, DKIM/DMARC fail, wrong domain); `linksIn` (exact host, port, userinfo, http, many, long, duplicates, HTML-only mail); `admit`; request validation.
- Worker (workerd pool, 20 s testTimeout per FU-500): `email()` stores only links and rejects otherwise; `take` is read-once and returns only `since` onward; the alarm deletes after retention (fake clock); bound refuses; the fetch path refuses without, with a forged, expired or wrong-aud assertion, and with the Owner's or owner token's identity, with fixtures from `@polyphony/testkit/access` (tests only, never the live process).
- Environments/deploy: the route row and `NEVER_PRODUCTION` rules with fixture mutations; the deploy refuses production for `mail-capture` even when the lists don't say so; `access-facts` reads and masks the CI client id.
- Infra: module and root tftests with the mock provider; production-absence node test.
- Live: scenario unit tests with OPS-0003's fake; `addSecret` redaction test.

## Risks and questions
- **Q1 (Stephen): does adding Email Routing to staging's subdomain change the apex's mail?** Cloudflare's subdomain page describes records on the subdomain only, but doesn't say whether the zone needs Email Routing enabled at the apex first, and enabling it there has historically meant Cloudflare's MX on the apex. The apex's mail is the Owner's real mail (see FU-135). The first `tofu plan` showing an apex record change must stop; this story never declares one, and its tests check that. If the zone needs Email Routing on the apex, that is the human-gated email-domain onboarding, and this story waits for it.
- **Q2 (Stephen): plan of the Cloudflare account.** On the Free plan, Email Sending sends only to verified destinations, so Fermata on staging could only mail the capture address after verifying it (a verification email that the capture Worker would itself reject). On Workers Paid this goes away. FER-0003's concern, filed as FU-530, but it decides whether the store ever receives anything.
- **Q3 (Stephen, minor): capture address local part.** Fixed word in the root (recommended, no manual step; senders are authenticated anyway) or a bootstrap-generated random one (harder to guess, but one more bootstrap secret and step).
- Rule-before-Worker ordering is unconfirmed (step 5 handles both outcomes).
- Storage is a Durable Object, not the R2/D1/KV the brief named (drift 1); the reviewer may prefer D1 after FU-440.
- Overlap with OVT-0001 and FUG-0003 (above).

**Follow-ups to file at build:** FU-530 (FER-0003: send from `mail_sending_domain`, put `mail_capture_address` on staging's allowlist, use `development/live/mail-capture/client.mjs` in the live replay; Q2). FU-531 (only if the rule must wait on a flag: turn it on after the first staging deploy).

## Plan review
<!-- The Plan reviewer writes here: round, verdict (APPROVE / CHANGES / ESCALATE), numbered findings, date. Keep earlier rounds. -->
