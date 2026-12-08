# PR notes: INFRA-0006 The bootstrap makes each environment's Subject pepper and sets the Owner SubjectId from it

## What was built
- **Part 0, its own commit (a412d66): the staging and production deploys build the WASM their Workers import.** `deploy/setup.sh --workers` runs, after the pinned tools and edge's locked install, `rustup toolchain install` (from `rust-toolchain.toml`), `cargo fetch --locked` and the gate's own `check.sh --only edge-wasm` (Counterpoint's and Fugue's WASM with the checksum-pinned `wasm-bindgen`). Only the `staging` and `production` jobs pass `--workers`. The setup step holds no secrets in any job. Without this, the first staging deploy after this story sets the Owner SubjectId would apply infrastructure and then fail to bundle Echo (a live bug on main, hidden by the config refusal).
- **`crates/subject-id`** (new, native only: `wasm32 = false`). `SubjectPepper` holds exactly 32 bytes, parsed only from its one unpadded base64url spelling. `Debug` is redacted and it has no accessor. `derive_subject_id` is HMAC-SHA256 under the pepper over Counterpoint's normalised address, then `subject_from_digest`. `derive_owner` runs Counterpoint's `normalise_email` first. The `subject-id` binary takes no arguments and reads one JSON object from stdin (4 KiB at most). It writes the normalised email and the SubjectId, or only a reason code on stderr. `vectors/subject-id.json` holds synthetic peppers and `example.test` addresses, accepted and refused. The vectors were made with `node:crypto`, and the crate gives the same answers.
- **The deploy's Owner check** (`deploy/lib/subject.mjs`, from `config.mjs`'s `checkJob` for `staging` and `production`). The check refuses in these cases:
  - the pepper isn't its one spelling;
  - the stored Owner email isn't already in its normalised form (the check never normalises it);
  - the SubjectId isn't 43 base64url characters;
  - the HMAC doesn't match (compared in constant time).
  Refusals name the variables only. `POLYPHONY_SUBJECT_PEPPER` is a secret of the two jobs, so it is masked first, required, and stripped from every root command.
- **Held back from every child.** `HELD_BACK` (the pepper, the Owner TOTP secret and the backup codes) and `childEnv` keep them out of the wrangler guard's environment and the live hook's. `rootEnv` drops them too. A Worker gets the pepper only through the 0600 bulk file, from a `subject-pepper` row in the generated-secrets manifest, put once. Any other kind on a `*SUBJECT_PEPPER` row is refused, so no Worker makes its own pepper. `secrets.json` stays empty until FER-0001 (FU-367).
- **The bootstrap's Subject pepper step** (`bootstrap/lib/bootstrap.mjs`). First, before anything changes, it refuses:
  - a config holding a pepper or a filled `POLYPHONY_OWNER_SUBJECT_ID` (an empty one is ignored with a note);
  - an Owner email outside `staging` and `production`;
  - `--rotate` naming the pepper, the email or the SubjectId.
  Then it plans each environment:
  - fresh: make;
  - both exist: keep, and say so;
  - half-made: refuse, unless `--rotate subject-pepper:<env>` is given and Stephen types the environment's name. The flag is refused when both exist.
  It makes and derives every pepper and compares staging's and production's Owner SubjectIds before any write. Then, per environment it makes, it writes the normalised Owner email, the pepper and the variable, in that order. The generic config loop no longer writes the Owner email. `makeDeriver` builds `subject-id` with only `PATH`, `HOME`, `CARGO_HOME` and `RUSTUP_HOME`, and with an explicit `--target-dir`. It runs the built binary with an empty environment and the input on stdin.
- **Settings and docs.** `settings.json` gains the secret in `staging` and `production`, and `deploy.yml` passes it to the two deploy steps only. The runbooks cover these: the config without the Owner SubjectId, the new step, the half-made recovery, `cargo` and the proxy note, the Owner check's refusal, and a table of every process in the two deploy steps with whether it sees the pepper. D-206 and D-207 are new, both PROPOSED. Follow-ups FU-367 to FU-369 are filed.

## Why
Every deploy refused because nobody could compute `POLYPHONY_OWNER_SUBJECT_ID`: it is an HMAC under a pepper that didn't exist (D-11, D-104). Stephen chose (card, 2026-12-08) that the bootstrap makes each environment's pepper now and sets the variable from it. The pepper can't rotate without orphaning every Subject (D-142), so it is never shown, never handed to a process that doesn't need it, and never remade silently. A pepper that no longer matches stops the deploy. GitHub environment secrets are the one store that both the bootstrap and the gated deploy reach. The alternatives (a Worker secret only, HKDF from the state passphrase, Secrets Store, OpenTofu state, showing it once) are in D-206. The native crate was chosen over deriving through `@polyphony/counterpoint` with Web Crypto: that would need a WASM build and edge's install on Stephen's machine before every bootstrap run (D-207). The vectors still pin Fermata's engine.

## How it's tested
- **Rust** (`crates/subject-id/tests/`):
  - every accepted vector gives its normalised email and SubjectId, including one already normalised;
  - every refused vector gives its reason code, never its input. The refusals cover non-ASCII, the Kelvin sign, a Cyrillic look-alike and two `@`. On the pepper side they cover 31 and 33 bytes, padding, whitespace, the standard alphabet and non-zero trailing bits (which Node's decoder would accept);
  - `Debug` is redacted;
  - properties: spellings that normalise alike give one SubjectId, two peppers give two, and a refusal is always a fixed code;
  - the binary, with an empty environment: every vector over stdin; malformed JSON, an unknown field and over 4 KiB are refused without quoting the input; any argument is refused.
- **Deploy unit tests** (`tests/deploy/unit/`):
  - the Owner check over the same vectors;
  - each mismatch (pepper replaced, SubjectId edited, email changed);
  - a malformed pepper, a non-normalised email (including each typed vector) and a malformed SubjectId;
  - staging's pepper against production;
  - the pepper is required and masked for `staging` and `production` only, and is in `settings.json` there only;
  - `rootEnv` and `childEnv` hold none of the three held-back secrets, and `checkJob` passes when the three agree;
  - the `subject-pepper` kind is put once, is refused when the pepper is missing or malformed, and a self-made Subject pepper row is refused;
  - the bulk file carries the pepper with mode 0600, is removed, and the pepper is in no argument or line;
  - the workflows read the pepper only in the two deploy steps, and setup steps hold no `env:` and pass `--workers` only in `staging` and `production`.
- **`deploy.test.sh`** (+4 scenarios). The job environments now hold a real-shaped pepper made at run time and a matching Owner SubjectId. Every scenario's leak check also looks for the pepper.
  - The `setup.sh --workers` call order, with stubs. Nothing is built without the flag, with no Worker, or outside Actions.
  - Each of seven mismatched or malformed values stops staging and production before tofu, the promotion check or wrangler runs. The output names the variables only.
  - The pepper and the Owner email are masked before any other output.
  - A stub wrangler and the live hook record their environments: no pepper, TOTP secret or backup codes, by name or by value.
- **Bootstrap unit tests** (with fakes):
  - fresh: email, pepper, then variable, per environment, and each environment's pepper is different;
  - the typed email is never written;
  - a re-run keeps everything and writes nothing;
  - each half-made state refuses with no write at all;
  - the typed remake: the right name remakes, a wrong name refuses, and the flag is refused when both exist;
  - each config refusal and each refused `--rotate`;
  - an empty Owner SubjectId is ignored with a note;
  - a missing Owner email is refused;
  - equal SubjectIds, both made or one kept, are refused with no write;
  - a leakage sweep: no pepper in base64url, base64 or hex, and no Owner email, in any log line, shown text or error;
  - the real `makeDeriver` against a stub `cargo` that leaves a stub binary, with sentinel tokens, `CARGO_TARGET_DIR` and a proxy variable in the parent. Cargo got only the four allowed names and the explicit `--target-dir`, and was built once. The binary got an empty environment, no argv and its input on stdin. No token, pepper or email is in any argv or environment.
  - round 2: whether an environment, its pepper and its SubjectId exist: any answer but GitHub's 404, and any failed secret or variable listing, refuses with nothing written; a pepper or SubjectId that appears after the plan refuses before any pepper write; the real `gh` adapter (against a fake `gh` with 150 environments) finds staging and production past the list's first page and reads every page of reviewers;
- **Not tested here:** the real `gh variable get` and `gh secret set` (they need GitHub; their argv shape follows the existing adapters); the real WASM build in a deploy runner (the gate's `edge-wasm` step runs the same command on every CI run); a11y (Playwright's Chromium can't be downloaded here).

## Deviations from the approved plan
These are recorded in the plan's "Changes during build". None changes intent, a trust boundary or an acceptance line.
- The follow-ups are FU-367 to FU-369, not FU-360 to FU-366. FUG-0003 (#64) had filed FU-360 to FU-366 inside this story's block, so seven planned follow-ups became three, grouped by who picks them up.
- Part 0 keeps its own `rustup toolchain install` and `cargo fetch --locked` rather than `check.sh --only fetch` (round 2's optional note). That step would also build the pinset and call `pnpm` from a `PATH` that `setup.sh` hasn't set yet.
- `rootEnv` drops the held-back names whatever the job, not only the job's own secrets.
- Two existing test fixtures named a `random32` row `SUBJECT_PEPPER`, which D-206 now refuses. They now say `DUPLICATE_KEY_PEPPER`, and those tests' intent is unchanged.
- D-142 merged (#44) during the build and already says the bootstrap makes the Subject pepper. D-206 now says it agrees rather than amends, and the story lists D-142.
- Two paths were added: `development/self-hosting.md` and `development/scripts/tests/self-hosting/**`. PLAT-0006's guide check requires every deploy job secret in the guide, so the guide now names `POLYPHONY_SUBJECT_PEPPER`. That suite's scratch copy of `config.mjs` also needs `subject.mjs`.

### Round 1 fixes
Each fix is test-first: the new test failed against the code (or the reviewer's mutant) before the fix.
- **Fresh repo (BLOCKING 1).** The pepper step runs before the settings create `staging` and `production`, and GitHub answers 404 when listing a missing environment's secrets. The bootstrap now asks `gh.environmentNames()` (`GET repos/{repo}/environments`) first. It treats an environment that doesn't exist yet as holding neither the pepper nor the SubjectId, so it makes both. Every refusal and the equal-SubjectId check still come before any write. The unit tests' fake `gh` now behaves like GitHub: an environment exists only once `applySettings` creates it (or a test seeds it), and listing a missing one's secrets or variables fails with a 404. Before the fix, 17 bootstrap unit tests failed on that 404. Two new tests cover it: a fresh repo's first run makes both peppers, and a fresh repo missing production's Owner email is refused with nothing written and no environment created.
- **The CLI hands the pepper to the Worker step (BLOCKING 2).** `deploy.test.sh`'s wrangler-environment scenario now runs the staging job a second time, in a scratch copy of the tree whose `secrets.json` gives Echo a `subject-pepper` row. The fake `pnpm` records any `secret bulk` file's path, mode and contents into the scratch dir. The scenario asserts three things: the file held `SUBJECT_PEPPER` equal to the environment's pepper, it was mode 0600, and it and its directory are gone. It also asserts that wrangler's environment, its arguments and the output never hold the pepper. The reviewer's mutant (`subjectPepper = undefined` in `cli.mjs`) now fails this scenario.
- **Non-ASCII vectors (BLOCKING 3).** `subject.test.mjs` now feeds the refusal test every refused vector's non-ASCII address, both as given and lower-cased while it stays non-ASCII: `ówner@…` and the Cyrillic `оwner@…` (already lower-case), and the Kelvin sign. A new test pins that those addresses are present. The Kelvin vector was already U+212A as a raw character, which looks the same as ASCII `K`. It is now written as the escape `\u212A` so it reads unambiguously. U+212A lower-cases to ASCII `k`, so it is checked only as given. The reviewer's mutant (`/^\S+$/u` in `isNormalisedForm`) now fails.

### Round 2 fixes
Test-first: the seven new unit tests failed (the module didn't export the real adapter, and the pepper step had no re-check) before the fix. Each of these mutants now fails a test: swallowing the environment lookup's, the secret listing's or the variable listing's error; reading any non-200 as missing; accepting a 200 for another name or with gh failing; dropping the re-check or either half of it; reading one page of reviewers.
- **An environment past the list's first page (BLOCKING 1).** The pepper step no longer lists environments. It asks for each of `staging` and `production` by name (`gh api --include repos/{repo}/environments/{name}`) through a new `gh.environmentExists(name)`. Only GitHub's 404 means missing. Every other answer refuses before anything is written: 401, any 403, 429, a 5xx, no HTTP status, gh failing after a 200, or a 200 for another name. Secret and variable listings that fail also refuse (`gh secret list` and `gh variable list` page by themselves, `per_page=100`). Two unit tests pin this: one where the lookup fails, in a fresh repo and in one where both peppers are made; and one for each environment where its secret or variable listing fails, which checks the pepper is untouched. The real adapter is now exported as `realGh({ ..., run })`, so it is tested against a fake `gh` with 150 environments, where staging and production sit on page 2.
- **The re-check after the settings (BLOCKING 1, defence in depth).** `writeSubjectPeppers` first reads again every environment it is about to make (by then `applySettings` has created it). If the pepper or the SubjectId isn't as the plan read it, it refuses before writing any Owner email, pepper or SubjectId in any environment. That covers one that was missing and has appeared, or, for a half-made remake, a value that went away or appeared. This is tested for each environment and each of the two names, and for a remake in both directions.
- **`reviewersByEnv` (non-blocking).** It reads `repos/{repo}/environments?per_page=100&page=N` page by page until a short page (at most 100 pages, then it refuses). A test where the agent is a reviewer on the 121st environment shows it reported.

## New dependencies
None. `subject-id` uses `base64`, `hmac`, `sha2`, `serde`, `serde_json` and `proptest`, all already workspace dependencies in `Cargo.lock`. The lockfile gains only the new workspace package.

## Blockers
None for merging. **Stephen merges this PR**, because it adds D-206 and D-207 to `requirements/`. After it merges, Stephen re-runs the bootstrap (`bootstrap.md`). It needs `cargo` from the workspace toolchain. On a machine behind a proxy, run `cargo fetch --locked` first. His config's empty `POLYPHONY_OWNER_SUBJECT_ID` can stay; a filled one must be removed.

## Follow-ups
- FU-367: FER-0001 derives with Web Crypto and a non-extractable key, runs the vectors in workerd, and adds Fermata's `subject-pepper` row. It also decides how the Owner's email can change after the bootstrap.
- FU-368: OPS-0006's leaked-secret runbook and OPS-0007's inventory cover a leaked Subject pepper (a re-key).
- FU-369: INFRA leftovers: the gate dry-run bundles each Worker; the bootstrap's `gh` children get a minimal environment; the sample Owner SubjectId becomes SubjectId-shaped; zeroising.

## Surprises
- Node's base64url decoder accepts a 43-character string with non-zero trailing bits, so two spellings decode to the same pepper. The deploy check therefore round-trips the value, and the vectors include such a spelling.
- FUG-0003 had used most of this story's follow-up block before the build started.

## Code review

### Round 1: CHANGES (2026-12-08)
Top tier. Reviewed 93a23fe (origin/main ab536a2 is an ancestor), the story, the approved plan with its "Changes during build", D-142/D-197/D-206/D-207 and the full diff. Ran: `cargo test -p subject-id` (11 pass), `bootstrap.test.sh` (4 scenarios, 29 units), `deploy.test.sh` (19 scenarios, 99 units), `self-hosting.test.sh` (3), `repo-settings.test.sh` (4), `check.sh --only workflows`, `backlog-lint.py` (clean). Checked the vectors with Python's `hmac`: every accepted SubjectId is HMAC-SHA256 of the `normalised` field. 37 mutations tried: 35 killed (guardEnv/runWith full env, no compare, no round trip, no lower-case check, pepper not required, rootEnv keeps held-back names, random32 pepper row allowed, setup with/without the WASM build, pepper in a setup step's env, no equal-SubjectId check, typed email written, cargo/binary given the parent env, no `--target-dir`, remake when both exist, half-made makes, no typed confirmation, `--rotate` of the pepper allowed, a filled SubjectId accepted, write order, a pepper in a log, stderr quoting input, one pepper for both environments, Rust trailing bits, Rust bin echoing input). Two survived (findings 2 and 3).

The design holds: the pepper is in no log, argv, child env, committed file or setup step; no silent rotation; staging and production SubjectIds are compared before any write; the deploy check, the crate and Counterpoint's D-197 normaliser agree on the vectors; part 0 builds the WASM in a step with no secrets. Deviations accepted: FU-367..369 (FUG-0003 used FU-360..366); the two self-hosting paths (PLAT-0006's guide check requires every deploy job secret); the `DUPLICATE_KEY_PEPPER` fixture rename (the tests' intent is unchanged).

BLOCKING
1. `development/scripts/bootstrap/lib/bootstrap.mjs:267`: `prepareSubjectPeppers` now runs before `gh.applySettings` (line 293), which is what creates the `staging` and `production` environments (`PUT .../environments/{name}`). On a fresh repo (a self-hoster's first run, which `self-hosting.md` sends to the bootstrap), `gh secret list --env staging` (line 171) answers 404, `ghJson` throws, and the bootstrap can never get past this point on any run, because settings are never applied. Fix: treat an environment that doesn't exist yet as holding no secrets and no variables (so: make), keeping derive-and-compare before any write; or move the step after `applySettings` while keeping its refusals before any secret write. Test: a fake `gh` whose `secretNames`/`variableNames` throw for an environment that `applySettings` hasn't created, and a fresh run passes.
2. `development/scripts/deploy/lib/cli.mjs:113`: replacing `process.env.POLYPHONY_SUBJECT_PEPPER` with `undefined` passes every suite. The plan's test plan promised that `deploy.test.sh` shows a `subject-pepper` row's bulk file carrying the pepper (and removed afterwards); only `workers.test.mjs` does, below the CLI. Add a `subject-pepper` row to the scratch `secrets.json` in `security_given_the_staging_and_production_deploys_then_wrangler_and_the_live_hook_never_see_the_pepper_totp_or_backup_codes` (deploy.test.sh:429) and assert the bulk file held the pepper, was mode 0600 and is gone, while wrangler's env still holds no pepper.
3. `development/scripts/tests/deploy/unit/subject.test.mjs:35`: the test's title says non-ASCII, but no input is lower-case non-ASCII, so widening `isNormalisedForm` to `/^\S+$/u` survives. Add the refused vectors' non-ASCII addresses (`ówner@…`, the Kelvin sign, the Cyrillic look-alike, lower-cased). `"Kelvin@example.test"` there is plain ASCII `K`; use U+212A.

Non-blocking
- FU-369's minimal env for the bootstrap's `gh` children stays open as planned.

### Round 2: CHANGES (2026-12-08)
Reviewed 7f7588b (CI: gate, a11y and check green). Ran `bootstrap/unit` (31 pass), `bootstrap.test.sh` (4), `deploy/unit` (100), the deploy.test.sh wrangler-environment scenario, and `backlog-lint.py` (clean). 12 mutations: 10 killed, 2 survived.

Round 1's three items are fixed:
1. Fresh repo: treating every environment as existing (17 tests fail), as missing (6 fail), or letting staging's or any environment's existence decide for the other (3 fail each) are all killed. A fresh repo's refusal still comes before any setting, environment or secret is written.
2. The CLI hand-off: `subjectPepper = undefined` in `cli.mjs`, a 0644 bulk file and no `rmSync` each fail the new scenario.
3. Non-ASCII: `/^\S+$/u`, a Latin-1 range and a range that allows everything except Cyrillic each fail `subject.test.mjs`.

BLOCKING
1. `development/scripts/bootstrap/lib/bootstrap.mjs:397`: `environmentNames` reads only the first page (`?per_page=100`, no `--paginate`). If a repo has more than 100 environments and `staging` or `production` is not on page 1, that environment is treated as missing. The bootstrap then plans "make", and `gh secret set` silently overwrites the existing pepper and the Owner SubjectId. That orphans every Subject, which D-142 and D-206 forbid. Errors other than 404 do fail closed (`ghJson` throws on a non-zero exit, and `null.environments` throws), but no test pins this. Making the environment listing swallow errors (`gh.environmentNames().catch(() => [])`) passes every suite, and so does making the secret listing swallow them. Fix:
   - Page the listing, for example `gh api --paginate "repos/{repo}/environments?per_page=100" --jq '.environments[].name'` split on lines. Alternatively, ask `repos/{repo}/environments/{name}` for each name and treat only a 404 as missing.
   - Defence in depth (recommended): in `writeSubjectPeppers`, for an environment that was missing at plan time, list its secrets again after `applySettings`. If the pepper or the SubjectId is now there, refuse before writing.
   - Add a unit test: when `environmentNames`, `secretNames` or `variableNames` throws (not as the 404 of a missing environment), the bootstrap refuses with nothing written.

Non-blocking
- `reviewersByEnv` (line 400) has the same one-page read, and it fails open: an agent that is a reviewer on an environment past page 1 goes unreported. The risk is small, because `applySettings` sets the reviewers of the managed environments anyway. Page it in the same change.

### Round 3: APPROVE (2026-12-08)
Reviewed 2e54c8d (origin/main is an ancestor; CI gate, a11y and check green). Ran `bootstrap/unit` (38 pass), `bootstrap.test.sh` (4) and `backlog-lint.py` (clean). The round 2 diff touches only `bootstrap.mjs`, its unit tests and these notes.

Round 2's item is fixed. 16 mutations: 13 killed, 3 survived (the notes below).
- `environmentExists`: reading any non-200 as missing, a 5xx as missing, no HTTP status as a 404, ignoring gh's exit status after a 200, and accepting a 200 for another name are each killed. So is `pepperState` swallowing the lookup's, the secret listing's or the variable listing's error.
- The re-check after `applySettings`: dropping it, checking only the pepper, checking only the SubjectId, and dropping the "went away" half are each killed.
- `reviewersByEnv` reading one page is killed.
- The `--include` parsing matches gh: `processResponse` in `pkg/cmd/api/api.go` writes `resp.Proto resp.Status`, the headers and a blank `\r\n` line to stdout before the body, on a 4xx too. Coloured output fails closed, because the JSON doesn't parse and the lookup refuses.

The implementer's question: `gh secret list --env X` and `gh variable list --env X` do page. Checked in gh's source on 2026-12-08, in v2.89.0 (this machine's gh), v2.106.1 (the latest, tagged 2026-12-03) and trunk. `getSecrets` and `getVariables` set `per_page=100` and loop on `RESTWithNext` until the `Link` header has no `rel="next"`. There is no limit flag on the environment path. So a pepper can't hide past 100 secrets, and nothing needs to change.

Non-blocking (for FU-369)
- If `pepperState` in the re-check swallows errors (`.catch(() => p.planned)`), every test still passes. The code is correct today. Add a test where a listing in the re-check fails and the bootstrap refuses with no pepper write.
- `environmentsPages` returning what it has at the 100-page cap, or treating a page that isn't an array as the end, also passes every test. `reviewersByEnv` only reports, so the risk is low.

## Post-approval update (2026-12-08)

Merged origin/main (b9397de: CTR-0007 #41) by hand. Only `requirements/decisions.md` conflicted: main appended "Motif health (CTR-0007)" (D-160) where this PR appends "The Subject pepper" (D-206, D-207); kept both sections in number order (D-160, then D-206/D-207), no entry text changed. `followups.md` and `readiness.md` merged cleanly; backlog lint is clean (`--write` changed nothing). Verified after the merge: `cargo test -p subject-id`, `bootstrap.test.sh` (4 pass), `deploy.test.sh` (19 pass), `check.sh --only backlog --only shellcheck`. Main's CI is red for an unrelated reason (serde 1.0.229 yanked; PR #65, still open, bumps it), so this branch's CI is expected to fail the same way until #65 lands.
