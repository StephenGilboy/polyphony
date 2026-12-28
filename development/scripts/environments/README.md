# Worker environments

Every Polyphony Worker has the same environment shape (D-46), the same routes as the route table (D-44), and reaches Cloudflare only through one guard (D-47). This page is the convention; the gate checks it.

## The shape

A Worker lives in `edge/workers/<component>/`, where `<component>` is lower-case words joined by single hyphens (`cadence`, `motif-echo`). Its only config is `wrangler.jsonc` (no `wrangler.toml` or `wrangler.json`).

```jsonc
{
  "name": "polyphony-cadence-local",          // the top level is local: never deployed
  "main": "src/index.ts",
  "compatibility_date": "2026-11-30",
  "workers_dev": false,                        // written out at every level
  "preview_urls": false,
  "vars": { "POLYPHONY_ENVIRONMENT": "local" },
  "kv_namespaces": [{ "binding": "REGISTRY", "id": "<local id>" }],
  "env": {
    "staging": {
      "name": "polyphony-cadence-staging",     // each env sets its own name
      "workers_dev": false,
      "preview_urls": false,
      "routes": [
        { "pattern": "{{host}}/mcp*", "zone_name": "{{zone}}" },   // placeholders: the guard fills them at deploy
        { "pattern": "{{host}}/.well-known/oauth-protected-resource/mcp*", "zone_name": "{{zone}}" }
      ],
      "vars": { "POLYPHONY_ENVIRONMENT": "staging" },
      "kv_namespaces": [{ "binding": "REGISTRY", "id": "<staging id>" }]
    },
    "production": { "...": "the same, with production's name, var and ids" }
  }
}
```

The full good examples are the fixtures in `development/scripts/tests/environments/fixtures/good/` (Cadence, Overture with its exact `/` route and `PublicChat` service binding, and a Motif with no routes).

Environment facts (the MCP resource URL that is the token audience, Worker names, the route table, the deploy config's variables and its synthetic sample) live once, in `edge/packages/testkit/src/environments.ts`. The checker imports them from there.

## Hosts and the Owner's identity are deploy config

Whoever deploys Polyphony is its Owner, and nothing of anyone else's is forced on them (D-104). So no host, zone or Owner detail is in the repo: committed routes hold `{{host}}` and `{{zone}}`, and every call through the guard needs these variables in its environment (INFRA-0004's deploy job sets them per GitHub Environment; the identity values that are secrets come from secrets, D-06). Nothing falls back to a default: a missing, empty or placeholder value refuses the call, naming the variable and never printing its value.

| Variable | What it is | Synthetic sample (never deployed) |
| --- | --- | --- |
| `POLYPHONY_STAGING_HOST` | staging's host: a lower-case DNS name, the zone or a name under it | `staging.example.com` |
| `POLYPHONY_STAGING_ZONE` | the Cloudflare zone staging's routes are on, by name (D-06) | `example.com` |
| `POLYPHONY_PRODUCTION_HOST` | production's host; must differ from staging's, so their token audiences differ (D-46) | `example.com` |
| `POLYPHONY_PRODUCTION_ZONE` | the zone production's routes are on | `example.com` |
| `POLYPHONY_OWNER_DISPLAY_NAME` | how the Owner is named wherever code would name them | `Example Owner` |
| `POLYPHONY_SITE_NAME` | the site's name | `Example Site` |
| `POLYPHONY_OWNER_EMAIL` | the Owner's email (a secret) | `owner@example.com` |
| `POLYPHONY_OWNER_SUBJECT_ID` | the Owner's SubjectId | `example-owner-subject` |
| `POLYPHONY_ACCESS_OWNER_IDENTITY` | the identity the Access policy allows (a secret) | `owner@example.com` |
| `POLYPHONY_LICENCE_HOLDER` | who holds the content's licence | `Example Owner` |
| `POLYPHONY_CONTENT_LICENCE` | the content licence in force (D-119) | `Example licence` |
| `POLYPHONY_LICENCE_REQUEST_POINTER` | where to ask for a commercial licence (D-103) | `Example pointer` |

Both environments' hosts are needed on every call, so the guard can check they differ. A host on a reserved name (`.test`, `.example`, `.invalid`, `.localhost`) or any value equal to the sample's is refused: the sample is a starting point, never deployed. The guard uses the hosts now; the identity values are required now so no deploy goes out without them, and the stories that use them read them from config (FU-200 to FU-208).

## Vars the deploy fills (CAD-0002)

A var may hold, as its whole value, one placeholder the guard fills at deploy, and nothing else with `{{` in it (rule `var-placeholder`). The top level is local and never deployed, so it holds none.

| Placeholder | Where | Filled with |
| --- | --- | --- |
| `{{mcp-url}}` | `env.staging`, `env.production` | that environment's MCP resource URL, `https://<host>/mcp` (the claims issuer Cadence signs as and every Motif checks) |
| `{{access-team-domain}}` | `env.staging` only | `POLYPHONY_ACCESS_TEAM_DOMAIN`: Access's team domain, the issuer of the `Cf-Access-Jwt-Assertion` |
| `{{access-aud}}` | `env.staging` only | `POLYPHONY_ACCESS_AUD`: the staging Access application's audience tag |
| `{{oauth-issuer}}` | `env.staging`, `env.production` | Fermata's OAuth issuer, `https://<host>/oauth` (FER-0004, D-255) |
| `{{owner-subject-id}}` | `env.staging`, `env.production` | `POLYPHONY_OWNER_SUBJECT_ID` from the deploy config: 43 base64url characters |
| `{{fermata-lifetimes}}` | `env.staging`, `env.production` | `POLYPHONY_FERMATA_LIFETIMES`: a JSON object with exactly `sign_in_link`, `access_token`, `grant_visitor` and `grant_owner`, each a number (its values are Fermata's startup's to judge, D-240) |
| `{{fermata-sign-in-limits}}` | `env.staging`, `env.production` | the `per_email` part of `POLYPHONY_FERMATA_SIGN_IN_LIMITS`, as `{"per_email":{...}}` (FER-0003 PR 3b, D-268); its values are Fermata's to judge when the form is used |
| `{{access-ci-client-id}}` | `env.staging` only | `POLYPHONY_ACCESS_CI_CLIENT_ID`: CI's Access service token's client id, the only identity staging's mail capture store answers (D-280) |
| `{{tonic-frame}}` | `env.staging`, `env.production` | `POLYPHONY_TONIC_FRAME`: exactly `owner`, `about` and `source`, judged by Tonic's own `parseFrame` (TON-0005; `lib/tonic.mjs`) |
| `{{cadence-health-policy}}` | `env.staging`, `env.production` | `POLYPHONY_CADENCE_HEALTH_POLICY`: Cadence's Health policy, a JSON object with exactly Counterpoint's eight `HealthPolicy` keys, each a positive whole number, `probe_timeout_ms` at most 30,000 (half the one-minute probe cron, `MAX_PROBE_TIMEOUT_MS`); the other rules are Counterpoint's to judge when the probe runs (CAD-0006, D-391) |
| `{{mcp-server-name}}` | `env.staging`, `env.production` | `POLYPHONY_MCP_SERVER_NAME`: Cadence's MCP `serverInfo.name` in that environment, 3 to 40 lower-case letters, digits or hyphens (CAD-0005, D-367) |
| `{{site-name}}` | `env.staging`, `env.production` | `POLYPHONY_SITE_NAME` from the deploy config: the site's name on Fermata's pages (CAD-0005) |
| `{{fermata-turnstile-sitekey}}` | `env.production` only | Fermata's production widget's sitekey, the production root's `fermata_turnstile_sitekey` output, read from production's state by `deploy/lib/production-facts.sh` (CAD-0005, FU-497); never a public test key. The widget's secret is the generated-secret kind `turnstile-secret`, written as Fermata's `TURNSTILE_SECRET` Worker secret in production only. Staging keeps the committed test pair (D-267) |
| `{{privacy-href}}` | `env.staging`, `env.production` | `https://<host>/privacy`, the privacy link on Fermata's pages (FU-491; production's since CAD-0005, FU-644) |
| `{{live-components}}` | `env.staging`, `env.production` | `POLYPHONY_LIVE_COMPONENTS`, which the deploy sets itself: the environment's whole deploy list minus the never-public Workers, as a JSON array of component names (OVT-0009; Overture's privacy notice lists exactly these, and Fermata offers, grants and accepts only the Scopes of its `motif-<id>` entries, D-379) |
| `{{backup-settings}}` | `env.staging`, `env.production` | what a data Worker needs to copy itself (OPS-0005, D-397): the commit (`GITHUB_SHA`), the recovery keys' public halves (`POLYPHONY_BACKUP_RECIPIENTS`), and the id or bucket name of each store it binds, read from its own filled bindings |
| `{{backup-verifying-keys}}` | `env.staging`, `env.production` | `POLYPHONY_BACKUP_VERIFYING_KEYS`: the public halves the `backup` Worker checks a copy's index with (OPS-0005, D-397) |
| `{{site-numbers}}` | `env.staging`, `env.production` | the three counts `site.numbers` shows, which the deploy makes from the commit it deploys; no variable to set (OVT-0011) |
| `{{content-licence}}` | `env.staging`, `env.production` | `POLYPHONY_CONTENT_LICENCE` from the deploy config (OVT-0009; Overture's terms of use name it) |
| `{{licence-holder}}` | `env.staging`, `env.production` | `POLYPHONY_LICENCE_HOLDER` from the deploy config (OVT-0009) |

A D1 `database_id` or KV `id` in `env.staging` or `env.production` may instead be the placeholder `{{<key>-d1-id-<env>}}` or `{{<key>-kv-id-<env>}}`, where `<key>` is the component's storage key (its name; a Motif's without `motif-`) and `<env>` the level's environment (rule `id-placeholder`). The guard fills it from `POLYPHONY_STORAGE_IDS`, the environment's storage ids by component (`{ "d1": { <key>: <uuid> }, "kv": { <key>: <32 hex> } }`, from OpenTofu's `storage` output), checking the id's shape; a missing or malformed id is refused, naming the placeholder and never a value (FU-450).

The Access facts are not deploy config an Owner sets: the staging deploy reads them from staging's state (`access_team_domain`, `access_aud` and CI's client id from `access_tokens`, `development/scripts/deploy/lib/access-facts.sh`), masks them, and hands them to the guard for staging calls only. A staging call whose config asks for them without the team domain and audience both, with CI's client id alone, or with one malformed, is refused, naming the variable and never its value; production never reads them.

## The rules, and why

Each finding names its rule in brackets.

| Rule | What it checks | Why |
| --- | --- | --- |
| `worker-name` | Top level `polyphony-<component>-local`; `env.staging` and `env.production` each set `polyphony-<component>-<env>` | D-46. An env without its own name deploys as `polyphony-<component>-local-<env>`. |
| `local-routes` | The top level has no routes | `wrangler deploy` with no `--env` deploys the top level; with no routes it can't take a path. |
| `workers-dev`, `preview-urls` | `false`, written at the top level and in each env | D-46. `workers_dev` defaults to true with no routes; `preview_urls` left out keeps the remote setting. |
| `environment-var` | `vars.POLYPHONY_ENVIRONMENT` is the level's environment | The same word in logs and code (D-46); `vars` aren't inherited. |
| `missing-env`, `unknown-env` | Exactly `env.staging` and `env.production` | D-46. |
| `route-table` | Each env's routes equal the table's for its component with `{{host}}` and `{{zone}}`, in any order; a component with no row (every Motif, D-02) has none; a row with `environments` (D-280) applies only there | D-44 (with D-80/D-81's Overture rows). |
| `route-host-placeholder` | Every committed route is `{{host}}/<path>` on zone `{{zone}}`: no literal host or zone | D-104: hosts are deploy config; the guard fills each env's at deploy. |
| `never-production` | A `NEVER_PRODUCTION` component (staging's mail capture store) has no routes and no placeholder in `env.production`; the deploy also refuses to put it on production when no deploy list keeps it off | D-280: it must never have a way in, or anything filled, on production. |
| `no-echo-in-production` | No `env.production` service binding names `polyphony-motif-echo-production`; the deploy also refuses a production run in which Echo is not on `staging-only.json` | D-18: Echo is the test Motif for local and staging, never public. |
| `var-placeholder` | A var holding `{{` is exactly one of the placeholders above, in an environment that placeholder is filled in | D-104: the deploy fills only what it knows; a stray or misplaced placeholder would deploy as a literal. |
| `id-placeholder` | A D1 or KV id holding `{{` is exactly its own component's placeholder for its own environment | FU-450: a Worker must never be filled with another component's or another environment's resource id. |
| `whole-host-route` | No route whose path is `/*`, `*` or empty, except the route table's one catch-all row (Overture's) | D-425: only Overture answers the rest of the host. |
| `route-shape` | A route is `{ pattern, zone_name }` only: no `custom_domain`, `zone_id`, `previews_enabled`, `enabled`, no bare strings | Custom domains and Previews routes bypass the table; zones are named, never by id (D-06). |
| `binding-names` | Every level declares the same bindings, except a service binding to Echo, which `env.production` leaves out (D-18, CAD-0005) | Bindings aren't inherited, so a missing one is a runtime surprise. |
| `var-names` | Every var set at the top level (local) is set in `env.staging.vars` and `env.production.vars` too; a deployed level may add its own | PLAT-0021: vars aren't inherited, so a var set only at local reaches no deployed Worker (launch night: Overture's site vars, fixed by FU-480). |
| `binding-resource` | In staging and production every binding names its resource: KV `id`, D1 `database_id` and `database_name`, R2 `bucket_name`, queue producer `queue`, service `service`, Durable Object `class_name` | Without one, Wrangler creates an unmanaged resource on deploy (automatic provisioning). Resources are OpenTofu's (D-47). |
| `cross-env-binding` | Every resource or Worker name a binding references (`database_name`, `bucket_name`, `queue`, `service`, `script_name`) is `polyphony-<name>-<that env>` | A staging Worker must never reach production (D-46). |
| `motif-binder` | No Worker but Cadence holds a service binding to a `polyphony-motif-*` Worker, at any level | TON-0005 (security): a Motif trusts claims only from Cadence, and only Cadence may call one. |
| `backup-entrypoint` | Only `backup` holds a service binding to a Worker's `Backup` entrypoint, and it binds no other entrypoint, at any level | OPS-0005 (D-396): a Worker's sealed copy goes to one collector, and that collector can call nothing else. `motif-binder` lets these bindings, and only these, through. |
| `safety-log-binder` | No Worker but Fermata binds the R2 bucket `polyphony-fermata-<env>`, at any level | OPS-0005 (D-398): that bucket is Fermata's safety log, what a restore of an older copy must not undo. A second Worker with the binding could read, change or delete it. |
| `owner-switch` | No Worker holds a service binding to an `OwnerSwitch` entrypoint, at any level, Cadence included | CAD-0008 (D-433): Disabling or Enabling a Motif is the Owner's command, run with their own Cloudflare login. A Worker with the binding would be a second way in. |
| `owner-pages-binder` | No Worker but Cadence holds a service binding to an `OwnerPages` entrypoint, at any level | FER-0013 (D-426): that entrypoint of Fermata's says who the Owner's browser session stands for, and opens and uses their Confirmations. The Worker that serves the pages asks Cadence, which decides what each page may ask. |
| `do-script-name` | No `durable_objects` binding names `script_name`, at any level, in any Worker | CAD-0006 (security 3): a binding with `script_name` reaches another Worker's Durable Object. Each Worker binds only its own classes, so nothing but Cadence's own code reaches its Motif registry. Sits beside `motif-binder`: both say which Worker a binding may reach. |
| `shared-resource` | No resource id or name appears in two environments, across every Worker, local included | The same, for ids, which carry no environment in their spelling. |
| `service-entrypoint`, `service-environment` | `services[].entrypoint` is a class name (D-82's `PublicChat`); `services[].environment` is refused | The entrypoint doesn't relax the name rule; a binding never picks another env of its target. |
| `do-exports` | `exports` holds only SQLite-backed Durable Objects (`{ type: "durable-object", storage: "sqlite" }`), each a class this Worker binds itself in `durable_objects` (no `script_name`); every level writes the identical map; never beside `migrations` | CAD-0006, D-390. Cloudflare's declarative exports replace migrations for new Durable Objects, and new key-value-backed namespaces are refused. Environments inherit a top-level `exports`, so a level that left it out would deploy a class nobody checked there. |
| `assets-shape`, `assets-directory`, `assets-setting`, `assets-file` | `assets` is `{ directory, binding, run_worker_first, html_handling, not_found_handling }` with a binding name (the same at every level, through `binding-names`); `directory` is a relative path to a real folder inside the Worker's own, not the folder itself and not a symlink; `run_worker_first: true`, `html_handling: "none"` and `not_found_handling: "none"` are written out; no `_headers`, `_redirects` or symlink anywhere in the folder | OVT-0001, FU-100: every request reaches the Worker first, so its one headers module answers everything (D-86) and nothing is served that it didn't ask for; `_headers` and `_redirects` would be a second source of headers and routes. |
| `observability` | `env.staging` and `env.production` each write exactly `{ "enabled": true, "logs": { "enabled": true, "invocation_logs": false, "head_sampling_rate": 1 }, "issues": { "enabled": true } }`; the top level (local) is free | OPS-0004 (D-305, D-306): Workers Logs keep the logger's lines, and Workers Issues feeds the Worker errors alert. Invocation logs stay off because each records the request's URL, and a Sign-in link's token is in its path (D-266). `observability` is inherited, so each deployed env writes its own. |
| `ratelimit-shape` | A Rate Limiting binding is `{ name, namespace_id, simple }`: a name, a positive integer `namespace_id` written as a string, and at the top level a `simple` of `{ limit, period }` (a positive whole `limit`, `period` 10 or 60) | FER-0003 PR 3b; the shape Wrangler takes. |
| `ratelimit-placeholder` | In `env.staging` and `env.production`, `simple` is exactly the marker `{ "limit": 1, "period": 60 }`, on a binding listed in `RATELIMIT_FILLS` (component and binding name) for that environment; the deploy replaces both numbers from that binding's deploy config, and refuses when it can't | D-06, D-268: a limit's numbers are deploy config, never in the repo. A string placeholder can't stand there (Wrangler and the Workers test pool refuse it), and the marker is the strictest limit they accept, so an unfilled config could only fail closed. |
| `ratelimit-namespace` | No `namespace_id` is used by two bindings, in one environment or across two, across every Worker | Bindings on one namespace share their counters (Cloudflare's Rate Limiting docs). |
| `turnstile-test-key` | No var in `env.production` holds one of Cloudflare's public Turnstile test keys (sitekey `[123]x` + 20 zeros + two of A-F; secret `[123]x` + 31 zeros + `AA`), whatever the var's name | D-267: a test key always passes, so it may stand only where Access already keeps the internet out (staging's committed test pair). Checked by value, so renaming the var doesn't slip one through; Fermata also refuses one at startup in production. |
| `send-email-shape`, `send-email-sender` | A `send_email` binding is `{ name, allowed_sender_addresses }` with exactly one sender written out; at the top level that sender is on a `.test` domain, in `env.staging` and `env.production` it is exactly `{{sign-in-sender}}` (the deploy fills `sign-in@<that environment's host>`, the same as Fermata's `SIGN_IN_SENDER` var) | FER-0003 PR 4b, D-269: the binding sends from that one address and nothing else (`E_SENDER_NOT_VERIFIED` otherwise), the sender is deploy config (D-104), and local never names a real address. |
| `ai-local`, `ai-shape` | A Worker that binds Workers AI writes `ai: { binding }` (no other key) in both `env.staging` and `env.production`, and never at the top level; that binding is the only one exempt from `binding-names` at local. Workers that never bind `ai` are untouched. | OVT-0007, D-387: Wrangler's `ai` binding always calls Cloudflare and bills, even in `wrangler dev`, so local dev and tests pass a fake `AI` instead (D-13). |
| `cron-shape` | `triggers` is `{ crons: [...] }` with one to three five-field cron expressions (digits and `* , - /`), nothing else | FER-0007 PR 4b, D-331: Fermata runs `scheduled()` hourly for the Owner alert digest; a cron is code-reviewed config like a route, never a CLI flag (the guard refuses `--triggers`). |
| `registry-cron` | Cadence writes `triggers: { crons: ["* * * * *"] }`, exactly, at every level | CAD-0006, D-390: the probe run feeds the Motif registry once a minute in every environment; an environment that dropped it would never probe, and the Health policy's `probe_timeout_ms` cap (30,000 ms) is half this period, so a run ends before the next starts. |
| `refused-key` | `account_id`, `route`, `previews`, `keep_vars`, `preview_id`, `preview_database_id`, `preview_bucket_name`, `remote`, `legacy_env`, anywhere | D-06; Worker Previews run outside the environments and outside Access; preview and `remote` bindings let local reach a deployed resource. |
| `unknown-key` | Anything outside the allowlist | Fails closed: a key nobody has written a rule for doesn't slip through. |
| `unreadable-config` | `wrangler.jsonc` is strict JSONC: comments and trailing commas only; no duplicate keys, BOM or trailing text | A duplicated `workers_dev` could be read either way. |
| `other-config-format`, `missing-config`, `component-name` | One `wrangler.jsonc` per Worker directory, under a component name | One file to check. |
| `not-a-directory` | Everything under `edge/workers/` is a real directory: no symlink, no file | A symlinked Worker would be skipped by the check yet followed by the deploy. |
| `generated-config` | No tracked `wrangler.deploy.<env>.json` under `edge/` | The guard's generated config holds a deploy's real hosts (D-104). |
| `wrangler-state` | No tracked `.wrangler/` path under `edge/`; no `.wrangler/deploy/` in a Worker directory | `.wrangler/deploy/config.json` redirects `wrangler deploy` to another, unchecked config. Local `wrangler dev` state (`.wrangler/state`) is fine untracked. The check looks for `.wrangler/deploy/` only in each Worker's directory; the guard walks up from it to `/`. |

Residual, not checkable offline: a KV `id` or D1 `database_id` that belongs to a production resource but appears nowhere else in the repo (the D1 `database_name` is checked, but the deploy uses the id). INFRA-0004 looks up bound ids' names before a deploy.

### The allowlist

Top level: `$schema`, `name`, `main`, `compatibility_date`, `compatibility_flags`, `workers_dev`, `preview_urls`, `routes`, `vars`, `observability` (`enabled`, `head_sampling_rate`, `logs`, `issues`), `upload_source_maps`, `kv_namespaces`, `d1_databases`, `r2_buckets`, `services`, `durable_objects` (`bindings` only), `migrations`, `exports` (Durable Objects only, see `do-exports`), `queues` (`producers` only), `assets` (the keys above), `ratelimits` (see `ratelimit-shape`), `send_email` (see `send-email-shape`), `triggers` (see `cron-shape`), `ai` (see `ai-local`; never at the top level), `env`. Each env: the same, without `$schema`, `main` and `env`.

**Adding a key or binding kind.** Not allowed yet, among others: `ai`, `assets`, queue `consumers`, `tail_consumers`, `unsafe`. The story that first needs one adds it to `lib/rules.mjs` with its rule (what it references, which env that must be, what must be explicit in staging and production) and a fixture mutation in `development/scripts/tests/environments/environments.test.sh` that the rule refuses, and adds a row above.

## Running the check

`development/scripts/environments/check.sh [root]` checks every `edge/workers/*/wrangler.jsonc` under `root` (default: this repo). Exit 0 on pass, 1 on any finding or error; every finding is printed. This is the entry INFRA-0002's gate step runs; until then the environments suite runs it over the real tree in the gate's `suites` step.

## Running wrangler: the guard

Every `wrangler` command that reaches Cloudflare goes through the guard; nothing runs `wrangler` directly (INFRA-0004's deploy script calls the guard, and its workflow policy refuses a bare `wrangler`):

```sh
node -- development/scripts/environments/wrangler.mjs edge/workers/cadence deploy --env staging --tag <sha>
```

Start it with `node --`: without the `--`, Node itself looks for an `--env-file` anywhere in the arguments.

The guard, in order:
1. refuses a Worker directory that is a symlink or not a directory, resolves its real path, and refuses a `.wrangler/deploy/config.json` in it or any directory above it;
2. runs the check over the whole tree, refuses on any finding, and refuses unless the Worker's real path is one of the directories the check read;
3. refuses `CLOUDFLARE_ENV` if it is set at all, and any call without exactly one `--env staging` or `--env production` (`--env x`, `--env=x`, `-e x`, `-e=x`), or without a complete deploy config (above);
4. allows only `deploy`, `versions upload`, `versions deploy`, `secret put|bulk|delete|list`, `tail`, `rollback`, `d1 migrations apply` and `d1 execute` (only `--remote`, `--json` and a required `--command`, for the deploy's storage check; never a file), each with its own short flag list; refuses `preview`, `dev` (local `wrangler dev` is run directly and never with `--remote`), `--`, and every flag that overrides the checked config (`--config`, `--cwd`, `--name`, `--route(s)`, `--env-file`, `--temporary`, provisioning flags, `--var`, `--keep-vars`, and others); refuses any flag value, inline (`--message=--temporary`) or as the next argument, that starts with `-`, since Wrangler would read it as another flag;
5. refuses a staging or production call while a `.env*` or `.dev.vars*` file is in the Worker's directory or `edge/`;
6. writes `<worker>/wrangler.deploy.<env>.json` (refusing if one is already there): the checked `wrangler.jsonc` with only that env, its routes the table's on that env's configured host and zone, its vars' placeholders filled (above), each listed Rate Limiting binding's numbers filled from its deploy config (`POLYPHONY_FERMATA_SIGN_IN_LIMITS`'s `per_network` for Fermata's `SIGN_IN_IP_LIMIT`, `POLYPHONY_CADENCE_GRANT_LIMIT` for Cadence's `GRANT_LIMIT`, CAD-0004, `POLYPHONY_CADENCE_PAGE_LIMIT` for its `PAGE_LIMIT`, FU-852), and no placeholder left;
7. gives that filled config only to an upload (`deploy` or `versions upload` without `--dry-run`). Every other command gets one with a stand-in for each filled value that isn't public, and no command has a private setting (`PRIVATE_CONFIG` in `lib/guard.mjs`) in its environment (D-428);
8. runs `pnpm exec wrangler` from `edge/` with the caller's command, `--env`, its allowed flags, then `--config <worker>/wrangler.deploy.<env>.json`, `--no-x-provision --no-x-auto-create`, and `--strict` for `deploy`; removes the generated file whatever happens; and passes wrangler's exit code through.

**One exception: the chat's live evals** (OVT-0014, `edge/workers/overture/evals/live.ts`). The Owner may start them by hand, and they open a remote `ai` binding with Wrangler's `getPlatformProxy`, on the Owner's own `wrangler login`. That goes around the guard and the `remote` rule, because the guard only plans calls for a deployed environment and the config is no Worker's. In their place:
- the config is written under `target/` for one run, holds that one binding, and has a random name that no deployed Worker has;
- `CLOUDFLARE_ACCOUNT_ID` must be set and reachable by the sign-in, which must be an OAuth one, and the Owner confirms the account's name;
- every other `CLOUDFLARE_*` or `CF_*` variable refuses the run, and so does every `WRANGLER_*` one but four that only set logs, telemetry and the banner;
- CI refuses it, a token budget bounds it, and the binding is closed however it ends.

No Worker's own config gains a local or remote `ai` (D-387).

### What it prints (D-428)

The guard holds back all of Wrangler's own text for an upload, `secret put` and `secret bulk`, because an error can repeat what was sent. It prints its own fixed lines instead:
- **It worked:** the Worker, and for an upload its bindings and vars by kind and name.
- **It failed:** the Worker, the exit status and a cause from its own list (`CAUSES_BY_CODE` and `CAUSES_BY_LINE`), or that the cause isn't listed. A failed upload is followed by the same Worker's dry run with stand-ins, whose output is shown, so a build error still shows in full.

Every other command prints as Wrangler does. Uploads, dry runs and secret commands also run with `WRANGLER_LOG=error` and no log file.

A new placeholder is private until it is added to `PUBLIC_PLACEHOLDERS` in `lib/rules.mjs`: until then a dry run shows its stand-in. A new deploy setting that holds a limit, cap or other operating number goes on `PRIVATE_CONFIG`. To add a cause, write its sentence in `lib/guard.mjs`; never copy Wrangler's text into the output. `development/runbooks/deploy.md`, "When an upload fails", says how to find one.

A generated config is made only by the guard, never passed in with `--config`. Other placeholders (D-94's Owner address) are filled the same way by the story that adds their key.

## Staging runs what production runs (PLAT-0020, D-372)

`development/scripts/environments/parity.mjs [--markdown]` reads the repo (never an environment's values) and lists, for staging and production: the Workers each deploys (the deploy lists, through `componentsFor`), the routes each serves (the route table), and for each deployed Worker its vars (each with where its value comes from: the placeholder the deploy fills, or `literal`), bindings (with the environment taken out of the names they reference), generated secrets and key pairs (`secrets.json`, through `generated.mjs`'s `appliesIn`), Rate Limiting bindings (period, and which deploy var fills the limit; never the number), crons and the other Wrangler settings (`SETTING_KEYS`, compared whole, printed only as "differs"), plus the env names each deploy job's deploy script sees in `deploy.yml` (workflow, job and step `env:`). Two committed literals for the same var are compared without printing either. Every env-level key is in `KNOWN_KEYS`, compared or ignored with a reason; a key that isn't fails the check and can't be excused in `parity-allowed.json`: add it to `KNOWN_KEYS` (and compare it) instead.

Every difference between the two must be listed in `parity-allowed.json` as `{ kind, subject, why, ref }`, with `subject` exactly as `parity.mjs` prints it and `ref` a decision or follow-up file that exists (`D-18`, `FU-741`). The check fails on a difference with no entry, on an entry whose difference is gone (remove it), and on an entry with no reason or a ref that names no file. A difference is a choice, not an accident: when you add one, say why in the same diff, where a reviewer reads it.

A production route that a staging prefix row of the same Worker covers (Overture's `/connect/assets` under staging's `/connect`) is not a difference. A gap both environments share (a var set only at a Worker's top level, which Wrangler doesn't inherit) is not a difference either; that is the `var-names` rule's (PLAT-0021). The environments unit tests run the check over the repo, so the gate's suites step runs it; `--markdown` prints the report the production-plan job shows before approval.
