# PR notes: INFRA-0002 Cloudflare infrastructure as code

## What was built
- **Roots** `infra/roots/{staging,production,shared}`. Each has the same `backend "s3"` block (R2, bucket `polyphony-tfstate-<root>`, key `<root>.tfstate`, `use_lockfile = true`; the endpoint and credentials come from the environment) and the same `encryption` block (`pbkdf2` from the sensitive `var.state_passphrase`, `aes_gcm`, `enforced = true` for state and plan). Staging and production have identical `main.tf` files apart from staging's own `dns` call, and differ only in `terraform.tfvars` (environment, host, storage map). The shared root imports the three state buckets with `prevent_destroy`. Lock files are committed.
- **Modules** `infra/modules/`, each with `tofu test`s on a mock provider:
  - `dns`: Polyphony's own records. Staging's proxied `AAAA 100::` host record.
  - `zone-facts`: reads, never changes. It reads Always Use HTTPS, URL normalization, the zone's transform, late transform, dynamic redirect and origin rulesets, and the account's Bulk Redirect ruleset.
  - `turnstile`: one widget, `polyphony-<component>-<environment>`.
  - `email`: Email Sending subdomain, optional Email Routing DNS.
  - `storage`: at most one D1, KV, R2 and queue per component, ids out by component.
  - No root calls `turnstile` or `email` yet. `access` is INFRA-0005's.
- **Commands** `development/scripts/infra/`:
  - `infra-plan.sh <root> [--drift] [--out]`: prints addresses and actions only, then runs the zone check. In `--drift` mode it uses `-lock=false` and fails naming each drifted resource.
  - `infra-apply.sh <root> <planfile> [--allow-destroy <addr>]...`: refuses deletes and replaces unless named. When there is nothing to change it applies nothing and says so. It reads tofu's plan exit code from `<planfile>.tofu-exit`, which `plan --out` writes.
  - Both refuse to run without the root's state credential, passphrase and token.
- **Libraries** (Node, no dependencies):
  - `hcl.mjs`: a small block reader.
  - `static-checks.mjs`: the gate's rules.
  - `plan-summary.mjs`.
  - `zone-assert.mjs`: D-44's route table and the rule prover.
  - `zone-facts.mjs`: Page Rules over the API, because there is no data source for them.
  - `state-bootstrap.mjs`: idempotent bucket, token and passphrase steps for INFRA-0004's bootstrap command, ending with a cross-root fence check.
- **Gate:**
  - `tofu` and `tofu-provider-cloudflare` are in `tools.table` for four platforms.
  - `tools.sh` keeps provider zips in `target/gate/providers` and expects six tools.
  - A new `infra` step, between `shellcheck` and `secrets`. It runs the static checks, `tofu fmt -check`, `init -backend=false -lockfile=readonly` plus `validate` per root, `tofu test` per module, INFRA-0003's `development/scripts/environments/check.sh` when it exists, and INFRA-0001's spike suites (FU-001).
  - `fetch` installs the spike's locked dependencies.
  - `shellcheck` covers `infra/**/*.sh` with `-P SCRIPTDIR`.
- **Round 1 fixes** (code review round 1):
  - Blocking 1: `plan-summary.mjs` counts a resource being imported (`no-op` with `change.importing`) as an `import` change, and each output change that isn't `no-op` as `output <action>: <name>`. `infra-plan.sh` passes tofu's own exit code (`--tofu-exit`): when tofu says 2 and the summary finds nothing, plan exits 2 saying tofu reports changes it doesn't name, and `--drift` fails. An import-only plan is applied, not skipped.
  - Blocking 2: the fence check also requires each credential to read its own bucket, and the read-only one to be refused a write there (`s3.canWrite`). An S3 client that is refused everything now fails the bootstrap.
  - Non-blocking 1: a rule whose `enabled` is missing or null is checked (test only; the code was right).
  - Non-blocking 2: `tofu-env.sh` also unsets `TF_REATTACH_PROVIDERS` and `TF_ENCRYPTION`.
  - Non-blocking 3: the bootstrap refuses to mint a passphrase when `<root>.tfstate` exists (`s3.hasObject`).
  - Non-blocking 4 and 6: added to FU-132 (Bulk Redirect rules fail the zone check) and FU-130 (mask the R2 endpoint).
  - Non-blocking 5: `infra-apply.sh` copies the plan file into its private work directory and shows and applies the copy.
  - Non-blocking 7: the static check requires the `pbkdf2` passphrase to be `var.state_passphrase`.
- **Round 2 fixes** (code review round 2):
  - Blocking 1: `plan-summary.mjs` decides whether a change destroys something from tofu's raw `change.actions` (any `delete`), not from the label. An import that also replaces (`import,replace`) or deletes is refused unless named with `--allow-destroy`, and allowed when named. Unit tests cover both orders of `delete,create` with `importing`, and the `--apply-check` command line.
  - Non-blocking 1: `--apply-check` takes `--tofu-exit`. `infra-plan.sh --out` keeps tofu's exit code beside the plan in `<planfile>.tofu-exit`, and `infra-apply.sh` passes it on. When tofu said 2 and the summary names nothing, apply refuses, saying tofu reports changes it doesn't name, and applies nothing. Without the file, an empty summary says "nothing the summary can name changes; nothing applied", never "no changes". INFRA-0004 carries both files between plan and apply.

## How it's tested
- `development/scripts/tests/infra/infra.test.sh` (22 scenarios, run by the gate's `suites` step):
  - Real `tofu`, offline:
    - State and a saved plan are encrypted at rest with the roots' own encryption block (no sentinel, `encrypted_data`).
    - A missing or wrong passphrase is refused, and the state is left unchanged.
    - Plan and apply output never shows a sensitive sentinel.
    - The provider installs from the mirror with no network.
    - A swapped zip in the mirror is refused by the lock file.
  - A stub `tofu` and a stub `fetch`:
    - The plan command prints no value, passphrase or token.
    - Drift uses `-lock=false`, never applies, and names the drifted resource.
    - A missing credential stops it before `tofu` runs.
    - No changes exits 0 for each root.
    - A second apply applies nothing and says so.
    - Deletes and replaces are refused unless named.
    - A rule touching `/mcp` fails, naming the rule.
    - A 403 names the missing permission, both from a tofu data source and from Page Rules.
    - An import-only plan and an output-only plan each exit 2 and fail drift, and the import is applied.
    - tofu's exit 2 with nothing the summary can name never prints "no changes", and fails drift.
    - Apply shows and applies a private copy of the plan file.
    - `TF_REATTACH_PROVIDERS` and `TF_ENCRYPTION` from the caller don't reach tofu.
  - The infra step on a scratch tree, offline:
    - A clean tree passes, and nothing is written in `infra/`.
    - fmt drift, a bad name and a failing module test each fail.
    - The environment check is honoured: failing fails the step, passing passes it, and an absent one is reported as "not present".
    - A failing spike suite fails the step.
    - A spike script with a shellcheck finding fails `shellcheck`.
- `development/scripts/tests/infra/unit/*.test.mjs` (61 tests, `node --test`):
  - Every naming case: `polyphony-cadence-prod`, upper case, hyphenated component, shared-root suffix, a hard-coded name in a module, an unreviewed type.
  - `access` outside staging, and modules that differ between staging and production.
  - Private values: a 32-hex id, an email, a default or a non-sensitive private variable, `account_id` in tfvars.
  - Backend and encryption: missing `use_lockfile`, missing `enforced`, `unencrypted`, a key in the backend, differing roots, a fourth root.
  - Lock and version mismatches, and CLI configs with `direct`, `network_mirror` or `host`.
  - The zone prover's safe and unsafe expressions, Page Rule patterns, and unreadable facts.
  - The state bootstrap: one-bucket policies, a fence leak fails, an S3 client refused everything fails, a read-only credential that can write fails, an existing state without its passphrase fails, an existing token without credentials fails, a second run creates nothing, no secret in the log.
  - Imports and output changes in the plan summary; a `pbkdf2` passphrase that isn't the variable; a rule with `enabled` missing or null.
- `gate.test.sh`: the step list includes `infra`, and the tamper scenario covers `tofu` and the provider.
- **Pending live (Q1 default, FU-132):**
  - `tofu plan` with no changes against the account.
  - An idempotent second apply.
  - Staging's credential refused on production's bucket.
  - R2 locking under two writers.
  - The state-bucket import.
  - The zone-facts data sources' real output shape.

  These are proven on INFRA-0004's first approved run. Nothing here ran against Cloudflare.

## Deviations from the approved plan
All are in the plan's "Changes during build":
- The lock files carry `h1:` hashes as well as the pinned `zh:` hashes, because validate checks the unpacked provider.
- Shared-root names: the state buckets end in the root they serve. The acceptance line now says so.
- `storage` is one of each kind per component, not lists.
- One fixture-id shape is allowed in tests.
- tofu working files go to `target/tofu/`.
- The passphrase is needed at `init` with a backend.

## New dependencies
- OpenTofu 1.13.11. 1.13.12 is not released yet; its changelog lists two CVE fixes (FU-138). The `SHA256SUMS` signature was checked against its Sigstore certificate's key; the certificate identity is OpenTofu's release workflow on `v1.13`. `cosign` wasn't available, so the Fulcio chain and Rekor entry were not checked.
- Cloudflare provider 5.30.0. `SHA256SUMS` is GPG-verified with key `5251A4978B9A4CD40C865BC3C76001609EE3B136`.
- Both are needed for D-47's IaC. They come only from `tools.table`, checksum-pinned, and the provider is installed only from the local mirror.
- The advisory databases (OSV, GitHub) were unreachable from this session (FU-138).

## Blockers
- None for merge. The live lines wait for INFRA-0004 (FU-130..FU-132).
- Round-1 Q1-Q3 took the Plan reviewer's defaults, and Stephen can overturn any of them here:
  - Q1: merge on stubs.
  - Q2: `drift` holds the per-root read-only state credential and passphrase. The read-secrets risk is spelled out in FU-130.
  - Q3: the email module is built and no root calls it.
- INFRA-0003 runs in parallel. Its `environments/check.sh` is called by path when present, and nothing in INFRA-0003's files is touched. Whichever PR merges second merges `main` into its branch: `check.sh`, `gate.test.sh` and `followups.md` are shared paths.
- Branch is `claude/project-thread-z21whi-infra-0002`, not `story/INFRA-0002-iac`.

## Surprises
- A lock file with only `zh:` hashes installs from a packed mirror but fails `validate`. The unpacked provider is checked against `h1:`.
- `tofu init` evaluates the encryption block whenever a backend is configured, so the passphrase must be present at init and not only at plan.
- The provider validates every id as 32 hex digits, even under a mock provider, and mock data can't call functions. Fixture ids therefore had to be literals.
- `cloudflare_rulesets.result` is deprecated in 5.30.0 in favour of `rulesets`.
- The spike's `run.test.sh` is most of the infra step's time (about 2 of 4 minutes). Each root's `init` unpacks a 200 MB provider.

## Code review

### Round 1: CHANGES (2026-12-07)
Read the story, the approved plan with its "Changes during build", D-44 (PR #16's branch) and the full diff. Ran `infra.test.sh` (17 passed, 54 unit tests), `backlog-lint.py` (clean) and shellcheck over `development/scripts/**` and `infra/**` (clean). Mutations: a host pin that is always "safe", a dropped `use_lockfile` check, a dropped 32-hex check and a narrowed prefix match were each caught. Treating `enabled: null` as disabled was not caught (note 1). Encryption: the three roots' blocks are identical, enforced for state and plan, and checked by the gate. A `TF_ENCRYPTION` override that sets `unencrypted` with `enforced = false` was refused by real `tofu` (tried offline). The provider comes from the mirror, with `zh:` and `h1:` locks, and a swapped zip is refused. The zone prover uses D-44's table exactly and fails closed. Paths are inside `paths:`, and there are no secrets, emails, ids or limits.

Blocking:
1. **Imports are invisible, so the shared root never takes its state buckets.** `development/scripts/infra/lib/plan-summary.mjs:18-29` drops every `no-op` change. A resource that is only being imported is `actions: ["no-op"]` with `change.importing` (OpenTofu's JSON plan format; the `importing` tag is in the pinned binary). So `infra-apply.sh:46-50` prints "no changes; nothing applied" for the shared root's first plan and never imports the buckets. `infra-plan.sh:94-104` exits with the summary's code and ignores tofu's own exit 2, so plan and `--drift` say "the account matches the repo" while imports or output changes are pending. Fix: count `change.importing` as an `import` change (and `output_changes` that aren't no-op). In `infra-plan.sh`, when tofu returns 2 and the summary is empty, treat it as a change, which fails in `--drift`. Add a unit test and a stub scenario for each.
2. **The fence check can pass vacuously.** `state-bootstrap.mjs:96-108` only checks that `canRead` is false on the other buckets. A client that reaches nothing (wrong endpoint, every error mapped to `false`) reports "verified". Fix: also require each credential to read its own bucket, and fail if it can't. Better still, check that the read-only one can't write its own. Add a test with an S3 stub that refuses everything, and expect the bootstrap to fail.

Non-blocking:
1. Add a test that a rule with `enabled` missing or null is checked (zone-assert.mjs:186). The code is right today, but no test pins it.
2. `tofu-env.sh:26-28`: also unset `TF_REATTACH_PROVIDERS`, which lets tofu use a running provider and skip the mirror, and `TF_ENCRYPTION`. The comment claims the caller's environment can't add another source.
3. `bootstrap` mints a new passphrase whenever the caller passes none. If `<root>.tfstate` already exists, that leaves the state unreadable. Refuse in that case.
4. A Bulk Redirect rule is `http.request.full_uri in $list`, which can never be proven safe. Any such rule on the account will fail the first live run. Say so in FU-132.
5. `infra-apply.sh` shows and applies the caller's plan file in place. Copy it into `$w` first.
6. The init and plan error output can include the R2 endpoint, which carries the account id. INFRA-0004 should mask it in public logs (add to FU-130).
7. The static check doesn't require the `pbkdf2` passphrase to be a variable.

### Round 2: CHANGES (2026-12-07)
Reviewed the fix commit e113f17 and the merges of `main` (5297ce9, 70b52b6). Ran `infra.test.sh` (21 passed), the unit tests (61 passed) and `backlog-lint.py` (clean). `main` has moved on by CTR-0002 since, and it still merges cleanly. Both round-1 blocking items are fixed, and each has a test that fails without its fix. I checked that by removing each piece and running the tests: the `importing` tag, the output changes, the own-bucket read and the read-only write check each turned one unit test red. The stub scenarios cover tofu's exit 2 when nothing is named, and an import-only plan being applied. The non-blocking items are done or filed in FU-130 and FU-132. Paths stay inside `paths:`. No test is skipped and no lint is weakened. The diff has no secrets, emails, account ids or limits, only public keys and checksums.

Blocking:
1. **An import that also replaces gets past the destroy refusal.** This was introduced by the round-1 fix. In `development/scripts/infra/lib/plan-summary.mjs:31`, the action becomes `import,${action}`, so an import that also replaces is labelled `import,replace`. `refusedDestroys` (`plan-summary.mjs:54`) checks for `=== "replace"` and `.includes("delete")`, so it doesn't catch `import,replace`. I tried it: importing with `actions: ["delete","create"]` gives `refusedDestroys(...) = []`, and `infra-apply.sh` would apply it without `--allow-destroy`. That breaks the acceptance line "deletes or replaces anything ... refuses". OpenTofu does plan an import plus a replace when the config forces a new resource. Fix: decide whether something is destroyed from the raw `change.actions` (`actions.includes("delete")`), or match `/(^|,)(delete|replace)(,|$)/`. Add a unit test for an import with `["delete","create"]` that must be refused, and one for the same change when it is named with `--allow-destroy`.

Non-blocking:
1. `--apply-check` doesn't get tofu's exit code. If a plan has changes the summary can't name, apply prints "no changes; nothing applied". That is safe, because it applies nothing, but the message is misleading. Consider saying "nothing the summary can name" in that case.

### Round 3: APPROVE (2026-12-07)
Reviewed the fix commit 9b0b6e5, the merges of `main` (24c4672, 12f595e, 765dea6) and a6dd750. Ran the unit tests (67 passed), `infra.test.sh` (22 passed), `backlog-lint.py` (clean) and the gate's pinned shellcheck 0.12.0 over every `*.sh` the step covers (clean).

- **Round-2 blocking 1 is fixed.** `plan-summary.mjs` now records `destroys` from tofu's raw `change.actions` (any `delete`), and `refusedDestroys` filters on that alone. So `import,replace` (both `delete,create` orders) and an import with `delete` are refused unless named with `--allow-destroy`, and are allowed when named. The unit tests and the `--apply-check` command-line test pin this. I put back the old label-based filter, and two tests went red.
- **Round-2 non-blocking 1 is done.** `infra-plan.sh --out` writes tofu's exit code to `<planfile>.tofu-exit`. `infra-apply.sh` checks it is 0 or 2 and passes it on. With exit 2 and nothing the summary can name, apply refuses and applies nothing. Without the file, apply never says "no changes". I tried two mutations: dropping the exit-2 refusal, and always printing "no changes". Each turned a unit test red. The stub scenario covers both the plan-then-apply path and the path without the file.
- **The merges and a6dd750 are fine.** The only hand resolution is in `followups.md` (24c4672), and it keeps both sides' rows. a6dd750 adds INFRA-0002 to ACC-0001's `depends_on` and regenerates that readiness row. It is outside this story's `paths:` by design, so the lint's overlap rule holds.
- **Paths and public-repo rules hold.** Every other file is inside `paths:`. No test is skipped and no lint is weakened. The new code has no secrets, emails, ids or limits. The 64-hex strings in the merge diff are `Cargo.lock` checksums from `main`.

Non-blocking:
1. `.tofu-exit` is trusted as written beside the plan. A stale `0` beside a plan that was swapped in by other means only affects the wording, since nothing the summary can't name is ever applied. INFRA-0004 should carry both files together as one artifact (as noted).
2. ACC-0001 stays in wave 2 while it now depends on a wave-3 story. The wave is only a hint, so nothing breaks, but the Orchestrator may want to move it to wave 3 or later.

## Fix after merge (2026-12-09): the shared root's import id
- **What broke.** The deploy workflow's `production-plan` job was the first run to plan the shared root. It failed with "The import id cannot be sensitive" (`infra/roots/shared/main.tf`, line 14). `var.account_id` is sensitive (D-06), and `tofu validate` in the gate can't see that, because variables are unknown there.
- **What changed.** The import id uses `nonsensitive(var.account_id)`, and the variable stays sensitive everywhere else. New `infra_print_redacted` in `lib/common.sh` prints tofu's log and error text with the account id replaced by `<account id>`. `infra_init`, `infra-plan.sh` and `infra-apply.sh` print through it. The options and the reasoning are in the plan's "Changes after build (2026-12-09)".
- **Where the id goes now.** It is on tofu's stdout ("Preparing import... [id=...]"), which every script writes to a private work file and never prints. It is in the plan JSON, which already held the sensitive value and is never printed or uploaded. It is no longer in printed errors from the infra scripts: the provider's API URLs carried it there before this change. INFRA-0004's `plan-readonly.sh` and `show-json.sh` still `cat` their errors: FU-378. Until then, GitHub's masking of `CLOUDFLARE_ACCOUNT_ID` covers them, as before. The step summary prints addresses, actions and the digest only.
- **Tests.** Two new scenarios in `infra.test.sh`, both failing on main:
  - Real tofu plans a copy of the shared root (verbatim apart from a local backend, no network, the proxy pointed at a closed port) with a sensitive sentinel account id. It must reach "Preparing import" for all three buckets.
  - An attacker reading the public log: plan and apply print a tofu error holding the account id in an API URL, and the output shows `<account id>`, never the id.
  The stub `tofu` gains `STUB_APPLY_RC` and `STUB_APPLY_ERR`.
- **No step for Stephen.** The next approved production run imports the three state buckets. After that, the import blocks are inert.
- **Surprise.** OpenTofu's `tofu test` with a mock provider can't exercise an import: it panics with "Importing is not supported in testing context". So the scenario plans with the real provider offline instead.

## Fix after merge (2026-12-11): the D1 update that never settled
- **What broke.** Every staging plan since `fermata`'s database was created showed `update: module.storage.cloudflare_d1_database.this["fermata"]`, and applying it never cleared it. OPS-0009's rotation job needs a clean plan, so it refused (run 48900899631, nothing changed).
- **Cause.** Cloudflare reports `read_replication: { mode: "disabled" }` for the database. The configuration left the attribute out, and provider 5.30.0 then plans an update each time.
- **What changed.** The storage module sets `read_replication = { mode = "disabled" }`, the mode the database already has. Replication does not change.
- **How it was checked.** The pinned provider ran against a local mock API: with the attribute out, apply then plan always shows one update; with it set, the plan is clean. The module's test pins the attribute, because `tofu test` with a mock provider can't show the repeated update. The live proof is the first staging plan after the one that applies this.

## Fix after merge (2026-12-12): the plan summary names what an update changes (#144)
- **What broke.** The D1 update above showed only as an address in every plan summary, so nobody could tell which attribute kept changing without running tofu by hand. The rotation job's refusal (run 48900899631) said the same: an address and nothing else.
- **What changed.** `plan-summary.mjs` gains `changedAttributes`: for an in-place update (and for drift), the top-level attribute names whose value differs, plus those only known after apply, marked so. The summary prints `update: <address> (changes: a, b)` and `drifted: <address> (update; changes: a)`. The rotation job's plan lines use the same helper. Names only: a value, or a key inside an attribute, is never printed. Creates, deletes and replaces are unchanged. FU-608 and FU-609 are filed from this incident.
- **How it was checked.** Unit tests cover a changed value, an unknown attribute, a nested unknown (`read_replication: { mode: true }`, so a check of `=== true` alone fails), a nested `false`, and a secret sentinel that must never print. The rotation suite runs real tofu and greps the new plan line. The infra unit tests, the backlog and notes checks, and the rotation suite ran locally before the push; the code is unchanged since the round 1 gate.
- **What slowed me down.** The plan JSON already held the answer. Without it in the summary, finding the D1 attribute took a mock API and a hand-run provider.

### Round 1 (fix, #144): CHANGES (2026-12-12)
1. Add a test where the unknown marker is nested (`after_unknown: { read_replication: { mode: true } }`), so replacing `unknownSomewhere(unknown[k])` with `unknown[k] === true` fails a test. Done: a new unit test; that mutation now fails it.
2. Add notes for this fix after merge, with this round recorded. Done: this section, and the tools.sh part in PLAT-0007's notes.

### Round 2 (fix, #144): APPROVE (2026-12-12)

- Both items are done. The nested after_unknown test fails when `unknownSomewhere` is changed to `=== true` (checked). The notes now have What slowed me down here and in PLAT-0007.
- The plan-summary units pass 18/18.
