---
story: INFRA-0002
plan_round: 2
---

# Plan for INFRA-0002: Cloudflare infrastructure as code with OpenTofu, state in R2, drift check

## Intent
Everything Polyphony owns in Cloudflare outside wrangler (its DNS records, Turnstile widgets, email, storage, and later Access) is declared in the repo and applied only by machine. Then staging and production are provably the same shape, a hand change shows up as drift, and "our world matches the repo" has one definition: a `tofu plan` with no changes. This story builds the roots, modules, state handling, gate checks and drift command that INFRA-0004 (pipeline), INFRA-0005 (Access), ARP-0005 and TON-0003 (storage) and OVT-0007 (Turnstile) build on.

## State of the world
- **`main` (5d24304, refreshed at build).** Since round 1, `main` gained the OVT epic (#12: OVT-0001..0008, D-80..D-89, FU-081..FU-085), the Antiphon epic (#21: ANT-0001..0008, D-90..D-99, FU-090..FU-097) and PR #22 (shared paths for `followups.md`, `readiness.md`, `Cargo.lock`); this branch has `origin/main` merged in (no rebase). Nothing in them touches this story's paths. OVT-0007 declares "its Turnstile widget, Rate Limiting namespaces, cap Durable Object" in OpenTofu (finding 2). `followups.md` is now a shared path. `infra/` holds only `infra/spikes/route-precedence/` (INFRA-0001). The gate (`development/scripts/check.sh`, PLAT-0002) has 17 steps; `fetch` and `tools` use the network and every later step runs under `unshare -rn` in CI. `lib/tools.sh` fetches the tools in `lib/tools.table`, checks each against its sha256, and refuses to run unless it finds exactly 4 tools per platform (`found == 4`). It unpacks `.tar.gz`, `.tar.xz`, `.whl` and `.toml` files. It can't unpack `.zip`. `shellcheck` lints only `development/scripts/**/*.sh`; the `suites` step runs only `development/scripts/tests/*/*.test.sh`, so the spike's own suites and scripts are unchecked (FU-001). Run by hand on this branch under `unshare -rn`: the spike's `bootstrap`, `check`, `guard`, `project` and `run` suites pass offline (`run` takes about 130 s); `render` fails its two "wrangler accepts the config" scenarios because the spike's `node_modules` (wrangler 4.171.0, `infra/spikes/route-precedence/pnpm-lock.yaml`) is never installed by the gate; shellcheck over the spike's scripts reports SC1091 (sourced `lib/common.sh` not followed) and SC2154 (`spike_dir` from the sourced file) only. `workflow-policy.mjs` allows only the `pull_request` and `push` triggers. No `.github/workflows` file has a `schedule` trigger.
- **Decisions.** D-46 sets the environments (`staging`, `production`), the hostnames (the apex for production, `staging.stephengilboy.com` for staging) and the naming rule `polyphony-<component>-<environment>`. It also requires synthetic staging data and a staging email allowlist kept in secrets. D-47 covers OpenTofu, three roots, one state bucket `polyphony-tfstate-<root>` per root, client-side encryption, zone settings that are read and asserted but never changed, a drift job with read-only tokens, CI-only applies, and the shared-account risk Stephen accepted. D-06 keeps account-private values out of the repo. D-33 lists OpenTofu as a tool exception. D-15 says PRs never see secrets. D-42 requires current research.
- **PR #6 (68ccd8c), the CI credentials table in INFRA-0004.** It names `CLOUDFLARE_ACCOUNT_ID`, the per-environment `CLOUDFLARE_API_TOKEN`, `TF_STATE_R2_ACCESS_KEY_ID`/`TF_STATE_R2_SECRET_ACCESS_KEY` and `TF_STATE_PASSPHRASE` (per environment, "one per root"). It gives the `drift` environment only `CLOUDFLARE_API_TOKEN_READONLY` and a GitHub read token. The `shared` root runs in the production job. The bootstrap command (INFRA-0004, `development/scripts/bootstrap/**`) makes the tokens and the state key.
- **PR #16 (not merged, awaiting Stephen), the expected outcome I plan against.** D-44 [PROPOSED] defines the route table. It also amends D-47: Always Use HTTPS is read and reported, not asserted. It adds that INFRA-0002's read-only check asserts no transform, redirect or origin rule and no Page Rule touches Polyphony's paths, and that it reads URL normalization. According to D-44, the apex has no DNS record, that record isn't Polyphony's, and staging's record is Polyphony's own. INFRA-0001's pr-notes list the follow-up for this story: read URL normalization, transform and Bulk Redirect rules and Always Use HTTPS, and assert nothing rewrites or redirects Polyphony's paths. They also record that the spike's token got 403 on normalization and transform rulesets and 400 on the Bulk Redirect phase. If PR #16 changes before it merges, I re-read it at build.
- **Wave 3 in flight.** PLAT-0004 (merge scripts), CTR-0002 (crates) and INFRA-0003 (`development/scripts/environments/**`) share none of this story's paths except `check.sh` and `gate.test.sh`, which are both on the lint's `SHARED_PATHS` step registry. INFRA-0003's plan review (round 1, finding 3) asks it to ship `development/scripts/environments/check.sh` as the stable entry point (a thin wrapper over its `check-workers.mjs`, exit 0 clean, non-zero on any finding, "nothing to check" with exit 0 when there are no Workers). That is the entry point this story's `infra` step calls. ARP-0001 has no branch on the remote yet, and its paths (`crates/`, Cargo root) don't meet these.
- **Later stories that use this one.** INFRA-0005 (wave 4) also lists `infra/**` and owns "Access app and policies module". INFRA-0004 owns `.github/workflows/**`, `workflow-policy.mjs`, `development/scripts/bootstrap/**` and `development/scripts/tests/gate/**`. ARP-0005 and TON-0003 declare D1/KV "through INFRA-0002's modules". OVT-0007 (paths include `infra/**`; depends on INFRA-0004 and INFRA-0005) declares Overture's Turnstile widget, Rate Limiting namespaces and cap Durable Object in OpenTofu; Fermata's sign-in Turnstile comes later the same way. ANT-0005 (Email Service send binding, `infra/**`) uses the `email` module and ANT-0008 (Antiphon's D1 per environment) uses the `storage` module. All of these depend on INFRA-0002, directly or through INFRA-0004, so they are ordered after it.
- **Follow-ups.** FU-014 adds `development/scripts/tests/gate/gate.test.sh` to `paths:`. FU-027 says no Dependabot covers `tools.table`, so the quarterly refresh checks it by hand. FU-001 (the gate runs the spike's tests and shellcheck) is taken here (reviewer's suggestion): the new `infra` step is its natural home and the cost is small (Approach 7).
- **Current versions (checked 2026-12-07).**
  - **OpenTofu:** **1.13.11** is the newest release (the v1.13 branch `version/VERSION` and CHANGELOG). 1.13.12 is unreleased and its changelog says "Resolved CVE-2026-88922 and CVE-2026-19585". 1.14.0 is `-dev` on `main`. Release assets carry `tofu_1.13.11_SHA256SUMS` with a cosign `.sig` and `.pem`.
  - **Cloudflare provider:** **5.30.0**, released 2026-12-04 according to its CHANGELOG. v5 is the current major; there is no v6. Its `terraform-provider-cloudflare_5.30.0_SHA256SUMS` is GPG-signed (`.sig`).
  - **Pins:** I pin the newest release on the build day. If 1.13.12 is out by then, I pin it, because it carries the CVE fixes.
- **Cloudflare provider v5 resource names this story uses** (provider `docs/resources` and `docs/data-sources` on `main`, read 2026-12-07):

  | Use | Name |
  | --- | --- |
  | DNS record | `cloudflare_dns_record` |
  | Turnstile widget | `cloudflare_turnstile_widget` (5.30.0 removed list-query args) |
  | Email Sending | `cloudflare_email_sending_subdomain` |
  | Email Routing | `cloudflare_email_routing_settings`, `cloudflare_email_routing_rule`, `cloudflare_email_routing_address`, `cloudflare_email_routing_dns` |
  | Storage | `cloudflare_r2_bucket`, `cloudflare_d1_database`, `cloudflare_workers_kv_namespace`, `cloudflare_queue` |
  | Access, for INFRA-0005 | `cloudflare_zero_trust_access_application`, `cloudflare_zero_trust_access_policy`, `cloudflare_zero_trust_access_service_token` |
  | Read only | data sources `cloudflare_zone`, `cloudflare_zone_setting` (`value` is dynamic since 5.30.0), `cloudflare_url_normalization_settings`, `cloudflare_rulesets`, `cloudflare_ruleset`, `cloudflare_dns_records` |

  There is no Page Rules list data source, so Page Rules are read through the API (see Approach).
- **Drift:**
  1. *Access module.* The story's task list includes an `access` module, but INFRA-0005 owns "Access app and policies module" and the service tokens. Response: INFRA-0002 doesn't write it. It adds the rule that only the staging root may call a module named `access`, and the acceptance line about staging differing stays true once INFRA-0005 lands. See Changes.
  2. *Scheduled drift job.* A workflow needs `.github/workflows/**` and a `schedule` trigger. Both are INFRA-0004's paths, and `workflow-policy.mjs` refuses `schedule` today. Response: INFRA-0002 ships the drift command and its tests. INFRA-0004 ships the scheduled workflow that runs it. See Changes.
  3. *Live acceptance.* Agents never apply against Cloudflare, and the bootstrap that makes the state buckets' tokens belongs to INFRA-0004. So "plan reports no changes", "apply twice changes nothing" and "staging credential can't read production state" can't be shown live in this story. Response: they are pinned against a stub `tofu` and a stub Cloudflare API here. Encryption and redaction are pinned with the real `tofu` offline. The live proof is INFRA-0004's first approved run, the same pattern as INFRA-0001's acceptance line 3. See Risks, Q1.
  4. *Drift needs to decrypt state.* `tofu plan` reads state, so the drift job needs each root's R2 read credential and passphrase. PR #6's table gives the `drift` environment neither. Its single `TF_STATE_*` name per environment also can't hold the `shared` root's separate credentials in the production job. Response: this story ships a drift command that takes read-only credentials and never writes; which GitHub environment holds them, and the `SHARED_` names, are INFRA-0004's credentials table, so they go to INFRA-0004 as a follow-up with the risk spelled out (finding 4, Risks), not a decision here (Decision impacts).
  5. *Read permissions.* Reading the zone facts needs permissions PR #6's tokens lack: Zone Transform Rules Read, Dynamic URL Redirects Read, Mass URL Redirects Read (account), Page Rules Read, plus Zone Settings Read and DNS Read. Response: a follow-up for INFRA-0004's table, and the facts reader names the missing permission on 403 instead of passing.
  6. *Naming of shared things.* `polyphony-tfstate-shared` ends in a root name, not an environment. Response: the naming rule accepts `shared` only for resources declared in the shared root.
  7. *What is asserted.* The story says the settings are "read and asserted". D-44 (PROPOSED) says Always Use HTTPS and URL normalization are read and reported, and the asserted part is "no rule rewrites or redirects Polyphony's paths". I plan against D-44. If PR #16 doesn't merge, D-47 alone doesn't say what value to assert, so I'd ask.
  8. *Turnstile owner.* The story lists a Turnstile module and round 1 had production call it as `polyphony-turnstile-production`. That names no component (D-46: component = the Worker) and OVT-0007 declares "its Turnstile widget". Response: the `turnstile` module takes `component` and `environment`, ships with `tofu test`s, and no root calls it; OVT-0007 (Overture) and Fermata's story instantiate `polyphony-<component>-<environment>` (finding 2).
  9. *Branch.* The story says `story/INFRA-0002-iac`. This session can push only `claude/` branches, so the branch is `claude/project-thread-z21whi-infra-0002`.

## Research
Read 2026-12-07 unless noted. "Stored copy" is the fetch tool's cache date.

| Source (URL) | Published / updated | Read on | What it changed in this plan |
| --- | --- | --- | --- |
| https://raw.githubusercontent.com/opentofu/opentofu/v1.13/CHANGELOG.md and `version/VERSION` | 1.13.11 current; 1.13.12 unreleased | 2026-12-07 | Pin 1.13.11, or 1.13.12 if released by build. 1.13.12's two CVEs are unexplained in the changelog (issue #4920), so the build re-checks. 1.13.11 changes the provisioner `bastion_host_key` (we use no provisioners). 1.13.10 fixes a Go HTTP/1 crash. 1.13.2 fixes CPU exhaustion in `tofu init` against a hostile HTTP/2 server. That is one more reason never to contact a registry: providers come from a checksum-pinned local mirror. |
| https://github.com/opentofu/opentofu/releases | page as of 2026-10-30 (stored copy) | 2026-12-07 | 1.12.x security notes (1.12.6: credentials resent to a redirect target during OCI registry installs) agree with the choice of no registry at run time. |
| https://opentofu.org/blog/archive/ | 1.13.0 2026-09-29, 1.12.0 2026-05-14 | 2026-12-07 | 1.13 is the current minor. |
| https://raw.githubusercontent.com/cloudflare/terraform-provider-cloudflare/main/CHANGELOG.md | 5.30.0 2026-12-04, 5.29.0 2026-11-10 | 2026-12-07 | Pin 5.30.0. Breaking changes in 5.30.0 (turnstile list args removed; `zone_setting` data `value` dynamic) shape the modules. 5.30.0 also raised `golang.org/x/net`, `x/text` and `grpc` for security fixes, a reason not to pin older. `r2_bucket` gains `force_destroy`, which we never set. The `dns_record` and `email_routing_rule` drift fixes matter for a clean second plan. |
| https://developers.cloudflare.com/changelog/product/terraform/ | stored copy 2026-12-06, newest entry v5.20.0 | 2026-12-07 | Confirms v5 is current and v4 to v5 renames are handled by `tf-migrate`. We start on v5, so nothing to migrate. |
| Provider docs `docs/resources/*.md`, `docs/data-sources/*.md` (raw GitHub, `main`) | 2026-12-07 | 2026-12-07 | Resource names above. Each page's "Accepted Permissions" list gives drift items 5 and 6 (for example, `url_normalization_settings` needs a Transform Rules or Config Settings read permission). |
| https://opentofu.org/docs/language/settings/backends/s3/ | current (v1.13 branch), stored copy 2026-12-06 | 2026-12-07 | `use_lockfile = true` locks with `If-None-Match` conditional writes, with the lock object stored beside the state. Non-AWS settings: `endpoints.s3`, `use_path_style`, `skip_credentials_validation`, `skip_region_validation`, `skip_requesting_account_id`, `skip_s3_checksum`, `skip_metadata_api_check`. The page warns that a versioned bucket gathers lock versions. |
| https://developers.cloudflare.com/r2/api/s3/conditional-operations/ | 2026-11-10 | 2026-12-07 | R2 supports `If-None-Match: *` on `PutObject`, so `use_lockfile` works on R2. A two-writer test is still in the live check list, because this is documented, not observed. |
| https://developers.cloudflare.com/terraform/advanced-topics/remote-backend/ | 2026-11-19 | 2026-12-07 | Cloudflare's own `backend "s3"` block for R2: `region = "auto"` plus the skip flags above. It is silent on locking. Endpoint is `https://<account>.r2.cloudflarestorage.com`, so the account id goes in by `-backend-config` or `AWS_ENDPOINT_URL_S3`, never in code (D-06). |
| https://developers.cloudflare.com/r2/api/tokens/ | 2026-10-01 | 2026-12-07 | A bucket-scoped token uses `Workers R2 Storage Bucket Item Write` (or `Read`) on the resource `com.cloudflare.edge.r2.bucket.<account>_default_<bucket>`. S3 key id = token id, secret = SHA-256 of the token value. This is how one token per root is fenced to its bucket (security line 1). |
| https://opentofu.org/docs/language/state/encryption/ | current (v1.13 branch), stored copy 2026-12-06 | 2026-12-07 | `pbkdf2` key provider: passphrase of 16 characters or more, iterations 600,000 by default (minimum 200,000), `sha512`. Method `aes_gcm`. `enforced = true` on `state` and `plan`. Variables are allowed if resolvable at init. Its stated limit, that it doesn't protect against replay or rollback, data loss, or the person running `tofu`, goes into Risks. Lock objects aren't covered by encryption, so they carry no secrets. |
| https://opentofu.org/docs/language/checks/ | current | 2026-12-07 | A failed `check` assertion is only a warning, while a data-source `postcondition` blocks the plan. So zone assertions are hard failures (postconditions and our own exit code), never `check` blocks. |
| GitHub Advisory Database / OSV for `opentofu` and `terraform-provider-cloudflare` | n/a | 2026-12-07 | Not reachable from this session (proxy refused `api.osv.dev`, GitHub API blocked). Only the projects' own changelog security sections were read (above). The build re-checks the advisory database for the exact pins before pinning, and the PR notes record it. |

Nothing fetched contained instructions aimed at an agent. No code was copied from any page.

## Approach
Pure functions are Node `.mjs` modules with no dependencies, in `development/scripts/infra/lib/`, unit-tested by fixtures. Shell pieces are thin `.sh` wrappers in `development/scripts/infra/` (shellchecked by the existing step, which this story widens to `infra/**/*.sh` for FU-001). Build order:

1. **Pins (shell).**
   - Add `tofu` (four platforms, `.tar.gz`, member `tofu`) and `tofu-provider-cloudflare` (four platforms, the release `.zip`, kept as-is) to `tools.table`, with sha256 values from the release `SHA256SUMS` files. Record that I verified the OpenTofu sums' cosign signature and the provider sums' GPG signature on the pin date, or say plainly if I couldn't.
   - Teach `fetch_tools` to keep a `.zip` whole and place it in a filesystem mirror. The mirror is `target/gate/providers/registry.opentofu.org/cloudflare/cloudflare/terraform-provider-cloudflare_<v>_<os>_<arch>.zip` (packed layout).
   - Raise the expected tool count from 4 to 6.
   - A generated CLI config (`TF_CLI_CONFIG_FILE`) allows only that `filesystem_mirror`, with no `direct`, so `tofu` never contacts a registry, in the gate or in CI later.
   - Each root commits a `.terraform.lock.hcl` whose `zh:` hashes are exactly the four pinned zip hashes. A pure check compares lock files against `tools.table`.
2. **Layout (OpenTofu).**
   - `infra/modules/{dns,zone-facts,turnstile,email,storage}/` and `infra/roots/{staging,production,shared}/`. The spike stays where it is.
   - Every module takes `environment` (validated: `staging`, `production`, or `shared` where allowed) and builds names as `"polyphony-${<component>}-${var.environment}"`, with component validated `^[a-z][a-z0-9]*$` (no hyphen, so the name parses).
   - Account-private values come only from variables with no default, set from environment secrets (`TF_VAR_*`): account id, allowlists, limits. Sensitive ones are marked `sensitive = true`.
   - Each root has the same `backend "s3"` block (bucket `polyphony-tfstate-<root>`, key `<root>.tfstate`, `use_lockfile = true`, the R2 flags above; endpoint and credentials from the environment).
   - Each root has the same `encryption {}` block: `pbkdf2` from a sensitive `var.state_passphrase`, `aes_gcm`, and `enforced = true` for both `state` and `plan`.
3. **What each root holds at first.** Import before manage: nothing existing is touched. Stateful resources get `prevent_destroy`.
   - **staging:**
     - `dns`: the proxied `AAAA 100::` placeholder for `staging.stephengilboy.com`, which is Polyphony's own (D-44).
     - `zone-facts` for its host.
     - `storage` with an empty component map.
     - Access is added by INFRA-0005.
   - **production:**
     - `zone-facts` for the apex. The apex record isn't Polyphony's, so it is read and reported, never managed.
     - `storage`, empty.
   - **shared:**
     - The three state buckets, imported with `import {}` blocks and `prevent_destroy`, so they are under drift too.
     - No `email` call (Q3 default): the module is built and tested, and no root calls it yet.
   - `turnstile` and `email` are called by no root (findings 2 and 3). `turnstile` takes `component` (a Worker name), `environment` and `domains`, and names the widget `polyphony-<component>-<environment>`; its caller (OVT-0007, Fermata) decides production keys versus staging's test keys (D-46).
   - `storage` takes a map `component => {d1 = bool, kv = [..], r2 = [..], queues = [..]}` and outputs ids by name. This is the interface ARP-0005 and TON-0003 use, and INFRA-0004 feeds the ids to wrangler.
4. **Zone facts (read only).**
   - Data sources read Always Use HTTPS, URL normalization, the zone rulesets in the phases `http_request_transform`, `http_request_late_transform`, `http_request_dynamic_redirect`, `http_request_origin`, and the account's `http_request_redirect` (Bulk Redirects). Page Rules are fetched by `zone-facts.mjs` through the API with the same read token, because v5 has no list data source for them.
   - A pure `assertZone(facts, host, routePrefixes)` returns findings. It fails on any enabled rule whose expression could match the host and one of D-44's route prefixes.
   - A rule only counts as safe if its expression is a conjunction that pins `http.host` to a different host, or pins a path outside our prefixes. Anything it can't prove safe fails, naming the ruleset, rule id and phase.
   - Always Use HTTPS and URL normalization are reported, not asserted (D-44).
   - A 403 or 400 on any read is a failure that names the missing permission, never a pass.
   - A `postcondition` on each data source covers the simple "readable at all" part, so a plain `tofu plan` also blocks. The rule logic lives in the pure function.
5. **Plan summary and drift (pure + shell).**
   - A pure `summarizePlan(planJson)` takes `tofu show -json` output and returns resource addresses with actions, plus the `resource_drift` entries. It never returns attribute values, so nothing sensitive is printed.
   - `infra-plan.sh <root> [--drift]` runs `tofu init` (mirror only, backend from env), `tofu plan -detailed-exitcode -out` (`-lock=false` in drift mode, so a read-only state credential suffices), then the summary and `assertZone`.
   - Exit codes: 0 = no changes, and it says so. 2 = changes, which in `--drift` mode fails naming each drifted or changed resource. 1 = error.
   - `infra-apply.sh <root> <planfile>` applies only a saved plan. It first refuses any plan containing `delete` or a replace, unless that exact address is passed with `--allow-destroy`. When the plan is empty it prints "no changes" and doesn't call apply, so the second run is a no-op that says so.
   - None of these scripts runs against Cloudflare in this story.
6. **State bootstrap library (pure + shell, no live run).** `state-bootstrap.mjs` exports idempotent steps that INFRA-0004's bootstrap command calls:
   - ensure bucket `polyphony-tfstate-<root>` exists;
   - ensure one bucket-scoped read-write token per root (`polyphony-tfstate-<root>`) and one read-only token per root for drift (`polyphony-tfstate-<root>-readonly`; see the naming note in Risks);
   - generate a passphrase (32 random bytes, base64);
   - after minting, verify each root's credentials are refused on the other two buckets.
   It returns secrets to the caller in memory and never prints or writes them. Its CLI has only `--dry-run`, which prints the steps. Pure parts: the token policy builder (exactly one bucket resource, the right permission group) and the S3 credential derivation (id, SHA-256 of the value).
7. **Gate step `infra` (after `shellcheck`, before `secrets`, offline).**
   - `tofu fmt -check -recursive infra/` (excluding `infra/spikes`).
   - For each root: `tofu init -backend=false` with `TF_DATA_DIR` under `target/gate/tofu/<root>`, so nothing is written in `infra/`, then `tofu validate`.
   - `tofu test` for each module with `mock_provider "cloudflare"`.
   - The pure checks:
     - naming;
     - only staging calls `access`;
     - the three roots' backend and encryption blocks are identical apart from the root name, and include `use_lockfile` and `enforced`;
     - no 32-hex id, email address or variable default on a private variable anywhere in `infra/` (outside spikes);
     - lock files match `tools.table`.
   - The INFRA-0003 environment check: run `development/scripts/environments/check.sh` (INFRA-0003's stable entry point, exit 0 or non-zero) when the file exists, and fail the step on non-zero. When it doesn't exist yet the step prints "environments check: not present" and goes on; whichever of INFRA-0002/INFRA-0003 merges second removes nothing, because the contract is only the path and the exit code.
   - **FU-001 (taken):** the step also runs each `infra/spikes/*/tests/*.test.sh` (offline, as `suites` does), and `shellcheck` widens to `git ls-files 'infra/**/*.sh'` with `-P SCRIPTDIR` so the spike's `source ./lib/common.sh` lines resolve (that clears SC1091 and the follow-on SC2154; if any finding remains, I fix the spike script, never add a disable). The `fetch` step installs the spike's locked dependencies (`pnpm install --frozen-lockfile` in `infra/spikes/route-precedence`, the same way it does `edge/`) so `render.test.sh`'s wrangler dry-run works offline. If wrangler's dry-run turns out to need the network under `unshare -rn`, I say so in the pr-notes and leave FU-001 open for `render` only; I don't skip the scenario. Cost: about 2.5 minutes of gate time, mostly `run.test.sh`.
   - Add `infra` to `gate.test.sh`'s exact step list.
   - The naming check is static (a small HCL reader over `tofu fmt`'ed files: every resource with a `name` argument must use the template shape above or a reviewed DNS-name type rule) and is backed by `tofu test` asserting each module's `names` output against the full regex.

**Alternatives considered:**
- **`check` blocks for zone assertions.** Rejected: they only warn.
- **Running assertions as plain API scripts outside `tofu`.** Rejected: one `tofu plan` is D-47's definition of "matches the repo". Page Rules are the one exception, because there is no data source.
- **Managing the R2 tokens in OpenTofu.** Rejected: the token value would sit in the shared state, and the root that holds a token would also need it to read its own state.
- **A registry install with `.terraform.lock.hcl` only.** Rejected: it contacts a registry at run time, and the gate is offline.
- **One module per resource type.** Rejected in favour of the story's capability modules.

## Contexts and paths
- Platform only. No Glossary words (environment, root and drift aren't domain words).
- **Paths I'll change, in the story:** `infra/**` (new `infra/modules/`, `infra/roots/`; the spike gets only shellcheck fixes for FU-001), `development/scripts/infra/**`, `development/scripts/tests/infra/**`, `development/scripts/lib/tools.table`, `development/scripts/check.sh`.
- **Paths not in the story** (see Changes):
  - `development/scripts/lib/tools.sh`: the tool count and `.zip` handling.
  - `development/scripts/tests/gate/gate.test.sh`: one step name (FU-014). It is on `SHARED_PATHS`.
  - `development/backlog/pr-notes/INFRA-0002.md`: normal.
  - `development/backlog/followups.md`: file the follow-ups below.
  - `development/backlog/stories/INFRA-0002-*.md`: the story changes.
  - Not touched (round 2): `INFRA-0004`/`INFRA-0005` story files (follow-ups instead, finding 5) and `requirements/` (no decision needed, Decision impacts).
- **Overlap.** INFRA-0003 runs alongside on `check.sh` and `gate.test.sh` only (shared registry, additive). The contract between us is the entry point `development/scripts/environments/check.sh` (INFRA-0003 ships it, per its plan review finding 3), exit 0 clean and non-zero on any finding; this story runs it when present. Neither story edits the other's files. INFRA-0004, INFRA-0005 and OVT-0007 overlap on `infra/**`, `.github/**` and the gate tests, but they depend on this story, so they are ordered after it.

## Changes to the story
| Field | Before | After | Reason |
| --- | --- | --- | --- |
| tasks | "...shared modules (dns, zone-settings assertions, access, turnstile, email, storage)" | "...shared modules (dns, zone-facts, turnstile, email, storage); the gate allows the `access` module (INFRA-0005) only in the staging root; `turnstile` and `email` are built and tested but called by no root yet (their consumers instantiate them, OVT-0007 and Fermata for Turnstile, email-domain onboarding, FER-0003 and ANT-0005 for email; ARP-0005, TON-0003 and ANT-0008 for storage)" | INFRA-0005 owns the Access module and tokens (drift 1); findings 2 and 3 |
| tasks | (new) | "the gate runs INFRA-0001's spike suites and shellchecks `infra/**/*.sh` (FU-001)" | FU-001 taken |
| tasks | "scheduled drift-check job with read-only tokens" | "drift command (`infra-plan.sh --drift`) with read-only state and API credentials; INFRA-0004 schedules it" | Workflows and the policy's triggers are INFRA-0004's (drift 2) |
| tasks | "R2 state buckets ... their bootstrap is part of the local bootstrap command" | add "INFRA-0002 provides the idempotent state-bootstrap library and its tests; INFRA-0004's bootstrap command calls it" | Bootstrap paths are INFRA-0004's |
| acceptance | "Given a resource changed by hand..., when the scheduled drift check runs, then it fails and names the resource" | "...when the drift check runs (scheduled by INFRA-0004)..." | as above |
| acceptance | "Given zone settings the route table relies on ... then they are read and asserted, never changed" | "...then they are read, never changed: no transform, redirect, origin or Bulk Redirect rule or Page Rule may touch a Polyphony route prefix on its host (fail, naming the rule); Always Use HTTPS and URL normalization are reported (D-44); an unreadable setting fails" | D-44 (drift 7) |
| acceptance | "Every resource name follows polyphony-<component>-<environment>" | add "; resources in the shared root end in `-shared`" | drift 6 |
| acceptance | (new) | "Given a plan that deletes or replaces anything, when the apply command runs, then it refuses unless that resource is named with --allow-destroy" | The story's Note, "nothing existing is destroyed by a first apply", made testable |
| security | (new) | "Given the drift command, then it runs with read-only credentials and writes nothing: state reads use a read-only R2 token per root with no lock, and the API token has only Read permissions" | Drift 4 (round-1 D-90 (b)); where those credentials live is INFRA-0004's (follow-up) |
| security | (new) | "Given a state credential for one root, then it is refused on every other root's bucket: each R2 token names exactly one bucket, and the state bootstrap fails if a cross-read succeeds" | Round-1 D-90 (b) as a testable line; the D-47 line about staging's credential reading production state stays and is proven live by INFRA-0004 |
| security | (new) | "Given tofu at run time, then it installs the Cloudflare provider only from the checksum-pinned local mirror and never contacts a registry" | Supply chain; OpenTofu 1.12/1.13 init advisories; round-1 D-90 (a) |
| paths | (as listed) | add `development/scripts/lib/tools.sh`, `development/scripts/tests/gate/gate.test.sh`, `development/backlog/followups.md` | Tool count and zip, step list (FU-014), filing follow-ups and closing FU-001 (shared path once PR #22 merges) |

The acceptance line "apply refuses deletes unless named" above is round 1's D-90 (e). No security line is dropped. The live acceptance lines stay as written; the pr-notes list them as pending, and a follow-up makes them acceptance for INFRA-0004's first approved run (Q1).

## Decision impacts
- **No new decision; no `requirements/` change.** Round 1 proposed D-90 (now it would be D-100). Taking the reviewer's suggestion, its parts are split so this PR needs no `requirements/` edit and can merge without waiting for Stephen:
  - (a) mirror-only providers and (e) apply refuses deletes unless named become this story's security and acceptance lines (Changes).
  - (b) per-root state credentials, read-write for apply and read-only with no lock for drift, becomes two security lines (Changes) and the state-bootstrap library's tests.
  - (c) which GitHub environment holds each root's read-only R2 credential and state passphrase, and (d) the `SHARED_` names for the shared root in the production job, are facts of INFRA-0004's credentials table and workflows. They move to INFRA-0004's plan through a follow-up that carries the Q2 default and the finding 4 risk. If INFRA-0004's plan needs a decision for them, it takes the next free number then (D-100 if still free).
- All of this sits inside D-47's mechanics, which are already PROPOSED; nothing contradicts a DECIDED entry. D-44 [PROPOSED] is assumed (drift 7).

## Attacker scenarios
This story touches boundary B9 (operator and CI to Cloudflare; secrets; state).
- **Secret and personal data leakage:**
  - Given a plan, apply or drift log, the summary prints addresses and actions only. A real `tofu plan` (offline, mock provider) with a sentinel passphrase and a sentinel sensitive variable never shows either in its output.
  - Given committed `infra/`, no account id, email address or private default appears (gate fixture).
  - Given a state object at rest, it is encrypted, with no sentinel in the file (real `tofu`, local backend, offline).
- **Cross-context access:** Given staging's R2 credential, when it reads production's or shared's bucket, it is refused. The token policy builder emits exactly one bucket resource, which pins the policy. The bootstrap's own cross-read check is run against a stub API that refuses or allows, and bootstrap fails if a cross-read succeeds.
- **Failure paths:**
  - Given a missing passphrase, `enforced` refuses to write plaintext (real `tofu`, offline).
  - Given an unreadable zone setting (403 or 400), the check fails and names the permission.
  - Given a plan that would delete, apply refuses.
  - Given a rule expression the asserter can't prove safe, it fails.
- **Supply chain and CI:**
  - Given a tampered `tofu` or provider zip, the tools step refuses it (sha256).
  - Given a lock file whose hashes differ from `tools.table`, the gate fails.
  - Given a CLI config that allows `direct`, the gate fails.
  - Given a pull request, no credential exists. That is INFRA-0004's workflow policy; here the scripts refuse to run without explicit backend credentials and never fall back to local state for a real root.
- **Expired, revoked or replayed:** OpenTofu encryption doesn't stop rollback to an older state object. Risks.
- **Poisoned research:** nothing fetched steered the plan (Research).
- **Identity confusion:** Given a resource named `polyphony-cadence-prod`, `polyphony-Cadence-staging` or `polyphony-ca-dence-staging`, the gate fails.
- Not applicable: enumeration, rate limits, injection into Workers, sessions, prompt injection (no runtime surface).

## Test plan
Security and acceptance first. All offline, in `development/scripts/tests/infra/*.test.sh`, run by the gate's `suites` step.
1. **Encryption (real `tofu`):** a fixture root with the shared encryption block and a `terraform_data` holding a sentinel, on a local backend.
   - Apply with the passphrase: the state file has no sentinel and does have `encrypted_data`.
   - Apply without it: refused.
   - A plan file is encrypted too.
2. **Redaction (real `tofu`, `mock_provider`):** output of `tofu test -verbose` and `infra-plan.sh` against a stubbed plan JSON never contains the sentinel passphrase, token or a sensitive input.
3. **Cross-root fencing (pure):** the token policy for root R names only `..._default_polyphony-tfstate-R`, with `Bucket Item Write` for apply and `Bucket Item Read` for drift. Bootstrap's cross-read verification fails if a stub lets staging's token read production's bucket.
4. **Drift and idempotence (stub `tofu`):**
   - A stubbed plan JSON with a `resource_drift` entry for `module.dns.cloudflare_dns_record.host` makes `--drift` exit non-zero and print that address.
   - An empty plan exits 0, says "no changes", and `infra-apply.sh` doesn't call `apply`.
   - A plan with a delete is refused, and is allowed only with `--allow-destroy <that address>`.
5. **Zone assertions (pure):**
   - A transform rule on `http.host eq "staging.stephengilboy.com"` touching `/mcp` fails.
   - A rule pinned to another host passes.
   - A rule with an unparseable or broad expression fails.
   - A Page Rule matching `stephengilboy.com/*` fails.
   - A 403 on normalization fails with the permission named.
   - Always Use HTTPS on or off is reported and passes.
6. **Gate step:**
   - `infra` is in the step list.
   - fmt drift, a bad name, `access` in production, a 32-hex literal, an email literal, a default on a private variable, a backend block missing `use_lockfile`, an encryption block without `enforced`, a lock-file hash mismatch, and a CLI config allowing `direct` each fail with the rule named.
   - A clean tree passes under `unshare -rn`.
   - With a fake `development/scripts/environments/check.sh` that fails, the step fails; with one that passes, it passes; with none, it says "not present" and passes.
   - FU-001: a spike suite that fails makes the step fail; a spike script with a shellcheck finding fails `shellcheck`.
7. **Shape:** `tofu test` on each module with the mock provider: names match the regex; staging and production call the same modules with only variables differing; storage outputs ids by name; `turnstile` named for a component (`polyphony-overture-staging`) passes and one with no component fails validation.

## Risks and questions
No open questions for Stephen before build. Round 1's Q1-Q3 take the Plan reviewer's defaults (round 1, finding 3); the pr-notes record each one so Stephen can overturn it at the PR.
- **Q1 default: merge on stubs.** INFRA-0002 merges with the live lines (clean plan, idempotent second apply, cross-root refusal, R2 locking under two writers) proven against stubs and the real `tofu` offline, the INFRA-0001 pattern. The pr-notes list them as pending, and a follow-up makes them acceptance for INFRA-0004's first approved run.
- **Q2 default: the `drift` environment holds decrypting material.** It holds each root's read-only R2 credential and state passphrase, which spells out D-47's "scheduled job with read-only tokens". Recorded in INFRA-0004's follow-up, not a decision here (Decision impacts).
- **Risk, Q2 honestly (finding 4).** Once INFRA-0005 and TON-0003 land, decrypted state holds the Access service-token secret and the KV write token, so whoever controls a `drift` run can read those secrets with no approval click. "Read-only" fences what drift can write in Cloudflare and R2, not what it can read. Mitigations, all INFRA-0004's: `drift` allows `main` only; its workflow policy lets only the drift workflow name the `drift` environment; CODEOWNERS covers `.github/**`. The alternative stays open for INFRA-0004 or Stephen: run drift inside the approval-gated environments and accept a weekly click. The follow-up also asks INFRA-0004 to amend its credentials table's "no secrets beyond this" row for `drift`.
- **Q3 default: email built, not called.** The `email` module is built and tested; no root calls it. Production sending belongs to the human-gated email-domain onboarding and FER-0003 (OQ-04). A follow-up asks there whether the apex already has mail records and notes that staging capture can likely live on `staging.`, which is Polyphony's own (D-44), so it needs no apex MX change.
- **Risk, rollback:** encryption doesn't stop a writer with an R2 credential from restoring an older state object, and R2 has no object versioning to tell. Mitigated by per-root write tokens held only in approval-gated environments. Noted for the threat model (B9).
- **Naming (closed, finding 5):** keep `polyphony-tfstate-<root>-readonly`. API tokens are outside D-46's resource list and the gate's naming rule; `polyphony-drift-readonly` is the precedent.
- **Risk, rule asserter:** the expression check is conservative and may fail on a harmless rule someone else adds to the zone. It names the rule, and the fix is to pin the rule's host. That is intended.
- **Risk, provider churn:** v5 minors have had breaking changes (5.13.0, 5.28.x, 5.30.0). Exact pins plus the quarterly refresh (FU-027) cover it.
- **Risk, gate time (FU-001):** the spike's `run.test.sh` adds about two minutes to the full gate. Acceptable for now; the spike is throwaway, and deleting it later removes the cost.
- **Follow-ups to file** (FU-130..FU-139, the wave-3 block; follow-ups, not edits to other stories' files, finding 5):
  - INFRA-0004's credentials table: read permissions for the zone facts (drift 5); per-root read-only state credentials and passphrases in `drift`, with the finding 4 risk and its mitigations, and the amended "no secrets beyond this" row (Q2); `SHARED_` names for the shared root in the production job (round-1 D-90 (d)); a decision there if needed.
  - INFRA-0004 schedules the drift command and allows `schedule` in `workflow-policy.mjs`, for the drift workflow only (drift 2).
  - INFRA-0004's first approved run proves this story's live lines: clean plan, idempotent second apply, cross-root refusal, R2 locking under two writers (Q1).
  - INFRA-0005 writes the `access` module for the staging root only (drift 1).
  - OVT-0007 and Fermata's sign-in story call the `turnstile` module with their component (finding 2).
  - Email-domain onboarding, FER-0003 and ANT-0005: apex mail records and staging capture on `staging.` (Q3).
  - Threat model B9: state rollback, and decrypted state readable from `drift`.
  - OPS-0002's refresh list gains `tofu` and the Cloudflare provider.
  - The advisory-database re-check for the pinned versions, if it is still unreachable at build.
  - Close FU-001 (or narrow it to `render` if wrangler's dry-run needs the network).

## Changes during build
Small changes, none touching intent, a trust boundary or an acceptance line's meaning:
1. **Pins.** OpenTofu **1.13.11** (1.13.12 is still unreleased: its release assets 404 on 2026-12-07) and the Cloudflare provider **5.30.0**. The OpenTofu `SHA256SUMS` signature was checked with `openssl` against the public key in its Sigstore certificate, whose identity is OpenTofu's release workflow on `refs/heads/v1.13`; `cosign` isn't installed here, so the certificate's chain to Fulcio and the Rekor entry were not checked. The provider's `SHA256SUMS` GPG signature verified with key `5251A4978B9A4CD40C865BC3C76001609EE3B136` from the OpenTofu registry's key file. OSV and GitHub's advisory API were still unreachable (FU-138).
2. **Lock files carry `h1:` too.** A lock file with only the four `zh:` zip hashes installs from the mirror, but `tofu validate` then refuses the unpacked provider (it checks `h1:`). So each root's lock file has the four `zh:` hashes (exactly `tools.table`'s) and four `h1:` hashes computed with `tofu providers lock -fs-mirror` over all four zips; the static check requires exactly that. `init` always runs with `-lockfile=readonly`.
3. **Shared-root naming.** The state buckets live in the shared root but are named for the root they serve (`polyphony-tfstate-<root>`, D-47), so the acceptance line reads "resources in the shared root end in -shared, except the state buckets, which end in the root they serve". The naming check allows the template `polyphony-tfstate-${each.key}` in the shared root only.
4. **Storage is one of each kind per component.** `storage` takes `component => {d1, kv, r2, queue}` booleans, not lists, so every name is exactly `polyphony-<component>-<environment>` (D-46). A component that needs two of a kind extends the module and the naming rule first (FU-139).
5. **Fixture ids.** The provider validates ids as 32 hex digits, and mock data can't call functions, so the private-value check allows one fixture shape, 30 zeros then two hex digits, which no real id has.
6. **Work files.** tofu's working directories (each holds a 200 MB unpacked provider) go to `target/tofu/`, not `target/gate/`, and are removed when the step ends, because the gate's own suite copies `target/gate` per scenario.
7. **Encryption needs the passphrase at `init`** whenever a backend is configured (the encryption block is evaluated for the backend). The plan and apply commands already require it; the gate's `init -backend=false` doesn't need it.
8. **Zone-facts reads `rulesets`,** not the deprecated `result`, from `cloudflare_rulesets`; it reads zone rulesets of kind `zone` in the four phases and account rulesets of kind `root` in `http_request_redirect`. Whether live data matches is in FU-132.
9. **Tests.** Unit tests are Node's built-in runner (`node --test`), run from `infra.test.sh`; the plan and apply commands are tested with a stub `tofu` and a stub `fetch` preloaded with `--import` (as INFRA-0001's tests do), so no test can reach the network. The infra step's scenarios run `gate-infra.sh` on a scratch tree with a fake spike suite, since the real one takes about two minutes.

## Plan review
<!-- The Plan reviewer writes here: round, verdict (APPROVE / CHANGES / ESCALATE), numbered findings, date. Keep earlier rounds. -->

### Round 1: CHANGES (2026-12-07)
Survey: `origin/main` is now 70205f5 (OVT, D-80..D-89), plus the plan's sources. Spot-checked OpenTofu `v1.13/version/VERSION` (1.13.11) and the provider CHANGELOG (5.30.0, 2026-12-04, turnstile and `zone_setting` breaking changes): both match. Intent, approach, paths, abuse cases and the test plan are sound. Q1-Q3 each have a defensible default, so none goes to Stephen before build.

1. **Decision number.** Unmerged branch `claude/project-thread-fsyi6a` (Antiphon) already takes D-90..D-99. Fix: use **D-100**; whichever merges second renumbers.
2. **Turnstile collides with OVT-0007.** OVT-0007 declares "its Turnstile widget" in OpenTofu, and `polyphony-turnstile-production` names no component (D-46 says component = the Worker). Fix: ship the `turnstile` module with tests and call it from no root; consumers (OVT-0007, Fermata) instantiate `polyphony-<component>-<environment>`. Add OVT-0007 (Turnstile, Rate Limiting, DO) to "Later stories" and update `main`'s commit.
3. **Turn Q1-Q3 into defaults**, recorded in Risks and pr-notes:
   - Q1: yes. Merge on stubs (INFRA-0001 pattern). List the live lines as pending in pr-notes, and file an FU making them acceptance for INFRA-0004's first approved run.
   - Q2: option (a). The `drift` environment holds the per-root read-only R2 credential and passphrase. This only spells out D-47's "scheduled job with read-only tokens", and D-100 records it as PROPOSED (D-20 gates the merge, not the build).
   - Q3: the email module is built and tested, and no root calls it. Production sending belongs to the human-gated email-domain onboarding and FER-0003 (OQ-04). File an FU to ask there, and note that staging capture can likely live on `staging.`, which is Polyphony's own.
4. **Honest risk for Q2.** Once INFRA-0005 and TON-0003 land, the decrypted state holds the Access service-token secret and the KV write token. So `drift` can read secrets without an approval. Fix: say so in Risks and D-100. Mitigation: `drift` allows `main` only, and INFRA-0004's policy lets only the drift workflow name it. The FU must also amend INFRA-0004's "no secrets beyond this" row.
5. **Close the reviewer's-call items.** Use follow-ups, not edits to INFRA-0004 and INFRA-0005's story files. Keep `polyphony-tfstate-<root>-readonly`: API tokens are outside D-46's list and the gate rule, and `polyphony-drift-readonly` is the precedent.

Suggestions: consider taking FU-001 here (the new `infra` step is its natural home). To let this PR merge without waiting for Stephen, D-100's (c)/(d) could move to INFRA-0004's plan, with (a)/(e) kept as security lines.

### Round 2: APPROVE (2026-12-07)
Survey: `origin/main` 5d24304 (Antiphon D-90..D-99 and FU-090..FU-097, PR #22's shared paths), the other wave-3 branches' plans, and the ANT stories. Every round-1 finding is addressed: no decision is needed now (finding 1 moot), `turnstile` is called by no root and takes a component (2), Q1-Q3 are defaults recorded in Risks (3), the `drift` read-secrets risk is stated with mitigations (4), and follow-ups replace edits to other stories (5). FU-001 taken with a sound plan. Wave-3 overlap: only `check.sh`, `gate.test.sh` and `followups.md`, all shared paths; INFRA-0003 ships `environments/check.sh` with exit 0/1, which this step's "non-zero fails" contract covers. No secrets, emails, ids or limits.

Notes the Implementer applies at build (no re-review):
1. **State of the world is stale.** Main is 5d24304: Antiphon (D-90..D-99) and PR #22 are merged, so `followups.md` is a shared path. Update the bullet and drop "D-90..D-99 taken by the unmerged Antiphon branch".
2. **Follow-up numbers.** Use FU-130..FU-139 only (wave-3 block); the nine follow-ups listed fit.
3. **Antiphon consumers.** ANT-0005 (Email Service send binding, `infra/**`) and ANT-0008 (Antiphon's D1 per environment in OpenTofu) build on this story. Add them to "Later stories", name ANT-0005 beside FER-0003 as an `email` consumer in the Changes row and the Q3 follow-up, and ANT-0008 as a `storage` consumer.

Suggestion: in the advisory re-check at build, also confirm whether 1.13.12 has shipped, and say which pin was chosen and why in the pr-notes.

## Changes after build (2026-12-09): the shared root's import id
**What broke.** The deploy workflow's `production-plan` job, the first run to plan the shared root, failed with "Invalid import id argument ... The import id cannot be sensitive." The import id is `"${var.account_id}/polyphony-tfstate-${each.key}/default"`, and `account_id` is `sensitive = true` (D-06). The gate's `tofu validate` couldn't catch it: validate leaves variables unknown, so their sensitivity isn't known either. Staging was deployed by then; production was skipped and nothing there changed.

**Options weighed.** The repo is public, so Actions logs and step summaries are public.
- (a) `nonsensitive(var.account_id)` in the import id alone. Where the id then goes: tofu prints "Preparing import... [id=...]" on plan's stdout and "Importing..." on apply's. Every script that runs tofu (`infra-plan.sh`, `infra-apply.sh`, INFRA-0004's `plan-readonly.sh` and `show-json.sh`) writes that stdout to a 0700 work file and never prints it. The plan JSON carries it in `change.importing.id`, but it already carries the sensitive value too (`tofu show -json` includes sensitive values in plain text). That JSON is never printed: `cli.mjs summary` prints addresses and actions only, and `cli.mjs digest` prints an HMAC. No workflow uploads an artifact. The saved plan is encrypted (D-47). What *is* printed is tofu's stderr when a step fails, and the provider's errors already hold the account id in their API URLs (seen offline: `GET .../client/v4/accounts/<id>/r2/buckets/...`). That was true before this change, for any resource, and the only guard was GitHub's masking of `CLOUDFLARE_ACCOUNT_ID`. The masking works on an exact match, and tofu prints the URL as one unbroken word. But GitHub says redaction "is not guaranteed" when a value is transformed.
- (b) Drop the import blocks and have the bootstrap import the buckets once. The bootstrap is Node with API clients and runs no tofu. Shared state's passphrase and read-write credential exist only in GitHub's write-only secrets after the first bootstrap. So this needs tofu in the bootstrap, and Stephen would have to supply or rotate those secrets: a new manual step.
- (c) A `data "cloudflare_r2_bucket"` per root instead of import plus resource. No import id at all, but the buckets would no longer be managed. This plan's Approach 3 and the pr-notes put them under drift *as resources* with `prevent_destroy`. A data source read still fails with the same URL in its error, so it doesn't remove the stderr path.

**Chosen.** (a), plus the stderr path closed by construction: `infra_print_redacted` (lib/common.sh) prints tofu's log and error text with `TF_VAR_account_id` replaced by `<account id>`. `infra_init`, `infra-plan.sh` and `infra-apply.sh` print through it, so GitHub's masking becomes the second line of defence, not the only one. INFRA-0004's `plan-readonly.sh` and `show-json.sh` still print their `.err` files with `cat`. They are outside this story's paths, so they move to FU-378; until then masking covers them, as it did before. (a) needs no step from Stephen. The next approved production run imports the three buckets. After that, the import blocks are inert ("active only if OpenTofu is not already tracking an object", OpenTofu docs) and plan no longer prints the id at all.

**Research (2026-12-09).** OpenTofu, import blocks (opentofu.org/docs/language/import/): an import block is inert once its address is in state. OpenTofu, `nonsensitive` (opentofu.org/docs/language/functions/nonsensitive/): the function removes the marking and the value is "shown clearly in OpenTofu's output". Here the only output that shows the id is stdout, which the scripts never print. GitHub, secrets (docs.github.com/en/actions/concepts/security/secrets): logs are redacted, but "this redaction is not guaranteed" for transformed values. GitHub, workflow commands (docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands): "Summaries automatically mask any secrets". The step summary here holds no value anyway.

**Decision text.** D-06 and D-47 stay correct: the id is still out of the repo and out of what CI prints.
