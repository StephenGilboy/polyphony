# Runbook: deploying

Nobody deploys by hand (D-47). Every push to `main` runs `.github/workflows/deploy.yml`:

| Job | Environment | Holds | Does |
| --- | --- | --- | --- |
| `staging` | `staging` | staging's deploy token and read-write state credential | applies staging's infrastructure; deploys every Worker tagged with the commit; runs the live checks' reachability scenarios (workers.dev and preview URLs) |
| `staging-live` | `staging-live` | staging's read-only state credential and passphrase only | reads CI's Access pair from state (D-150); derives staging's TOTP secret (D-170); runs the live checks through Access |
| `production-plan` | `production-plan` | read-only production and shared credentials (D-171) | checks `drift.yml` and `live-nightly.yml` are enabled; posts the parity report (D-372); plans shared and production; posts the summary and digest |
| `full-check` | `production-gate` | nothing: Stephen's approval, then `actions: write` to start a full `check.yml` run (D-363) | finds a passed full `check.yml` run (scheduled or manual) on exactly this commit, or starts one on `main` and waits up to 40 minutes; fails if it fails, never finishes, or `main` has moved on |
| `production` | `production` | production's write credentials, after `full-check` | refuses an older commit or one without a passing `staging-live`; re-plans and refuses a changed digest; applies shared, then production; deploys the same commit; runs the live checks' unauthenticated subset |

Every environment allows only `main`. Only `production-gate` has a reviewer: Stephen, with admin bypass off and prevent self-review on (D-172, D-363). It holds no secrets; `production`, which holds them, starts only after `full-check` passes in it. Run the bootstrap right after the PLAT-0018 merge: it adds `production-gate`'s reviewer before it takes `production`'s away, so there is never a moment with neither. The weekly `drift.yml` plans every root read-only and compares the repo settings with `development/scripts/repo-settings/settings.json`. Green means two things (FU-912). For staging, the account matches the repo. For production and shared, no managed resource and no zone setting the code reads has moved since the last deploy; `main` may still hold changes that aren't applied. The run's `infra` job lists them on its "planned change(s) not applied" line, and so does the `production-plan` summary of the newest deploy run. A change that stays on that line after a production deploy is one no deploy clears: compare the `drift` environment's copy of the secret behind it with `production`'s. The nightly `live-nightly.yml` runs `staging-live`'s steps against staging (D-250).

## Before the first deploy

1. Run the bootstrap (`bootstrap.md`).
2. FU-132's live lines, on the first approved run, recorded in a results PR:
   - each root's plan reports no changes against the account once applied, and a second apply changes nothing and says so;
   - staging's state credential is refused on production's and shared's buckets (the bootstrap's fence check also proves this);
   - R2 locking holds under two writers;
   - the shared root imports the three state buckets;
   - the zone-facts data sources return what `zone-facts.mjs` reads;
   - prevent self-review refuses Stephen's approval of a run he started himself, and the agent account is refused an approval;
   - `drift.yml` passes when run by hand (`workflow_dispatch`).
3. FU-153: run the OQ-14 probe kit after the first staging apply.

## Approving production

**Hold every merge to `main`, the Owner's own too, from the moment a release is named until its `production` job has finished, not just been approved.** A newer commit that passes `staging-live` in between makes `production` refuse this one (["A refused promotion"](#a-refused-promotion)).

The run stops at `full-check`, in `production-gate`. Approving it starts nothing secret: `full-check` uses the passed nightly or manual full `check.yml` run on this commit, or starts one and waits (about 10 minutes; it shows in the Actions tab as a `check` run triggered by `workflow_dispatch`). If that run fails, production doesn't start: fix it on `main` and let the next push deploy. If it says `main` has moved on, approve the newer run instead. Then `production` runs. Before approving, open the run's summary: the `production-plan` job lists every change for shared and production (addresses and actions, never values) and a digest. Above the plan, the summary shows the parity report (PLAT-0020, D-372): what staging and production each run, and every difference between them with its reason and decision or follow-up. A difference with no reason fails `production-plan` before it plans; fix `parity-allowed.json` or the difference on `main`. Approve only if the changes are what you expect, and only if `development/scripts/numbers.sh index followups --open --release` names no story whose work is in the run: each follow-up tied to a release is closed, or you waive it in its `status`, first (D-371). On approval, `production` re-plans; if the plan's digest differs from the one shown (someone changed the account in between), it refuses, applies nothing, and asks for a re-run: re-run the workflow and review the new plan. A plan that differs only by refresh (drift the plan doesn't change) keeps the same digest. After the run, ask the chat a question (below).

The digest is written in letters g to v (each hex digit moved up the alphabet), never digits or a to f. GitHub drops a job output whole if any secret's value appears in it, and a short numeric secret such as the budget alert limit turned up inside the old hex digest in about one run in five, so `production` got no digest and refused (FU-638). If `production` ever refuses with "no digest from the production-plan job", look in the `production-plan` job's log for "Skip output 'digest' since it may contain secret": a secret short enough to collide has been added, and the fix is to keep it out of `production-plan`'s environment or out of the digest's alphabet. Nothing is applied in either case.

If `production` refuses with "the plan changed since it was shown" on the same commit, with nothing changed in the account in between, the two jobs planned with different inputs. Both print the digest in parts (FU-665): `production-plan` in the run summary, `production` in its log. Compare them line by line. A different `key check` means the `production-plan` and `production` environments hold different `TF_STATE_PASSPHRASE` values (the digest's key); with no production state yet, nothing else would show it. A different line for one address names the change whose inputs differ: for the alert policies, the two environments' `TF_VAR_alert_emails` or `TF_VAR_budget_alert_limit`. Make the copies the same in the bootstrap config (`bootstrap.md`) and re-run the bootstrap, then a fresh deploy run. The parts are keyed fingerprints and show no value.

### The pre-flight before the apply (CAD-0005 PR 2)

Once the digest matches, `production` checks two things read-only before applying anything, and names every gap at once (`production: pre-flight refused (n); nothing applied or deployed:`):

- **The host's record.** The production plan must keep a proxied DNS record for `POLYPHONY_PRODUCTION_HOST` (the `module.dns` record Polyphony owns, D-368). Without one, or unproxied, Polyphony's routes can't run on the host.
- **The sign-in sender.** `sign-in@<host>` must be onboarded for Email Sending: public DNS must answer a DKIM record at `cf-bounce._domainkey.<host>` and an MX at `cf-bounce.<host>`. It asks a public DNS-over-HTTPS resolver, with no credential. If it refuses, run `bootstrap.sh --config <file> --onboard-production-mail` (`bootstrap.md`, "Production's sign-in mail"), wait a few minutes for the records, and start a fresh run. If the resolver can't be reached, it refuses rather than assume.

Missing deploy config (the server name, lifetimes, sign-in, OAuth and grant limits) is refused earlier, at the job's start, for any Worker the run deploys.

### The release dry run before the apply (PLAT-0021 PR 2)

In the same step as the pre-flight (both run, so one run names every gap of both), `production` resolves the release it is about to make, changing nothing:

- It reads production's Turnstile pair and storage ids from production's state as they are now. A fact this run's plan makes (an output it creates or changes) has no value yet: the dry run uses a well-formed stand-in and says so (`<fact>: made by this run; a stand-in was used`). A Turnstile pair missing from state that the plan doesn't make is a gap; so is a storage id a Worker binds that state doesn't have.
- It fills every deployed Worker's config exactly as the Workers step will (the two share one helper), and names every gap in every Worker, not just the first.
- It bundles each Worker that fills with `wrangler deploy --dry-run` through the guard (nothing is uploaded).
- It plans each Worker's generated secrets against the secret names it already has (values are made and dropped at once; only names are printed).
- It looks for a store or a Worker that was lost with its data (OPS-0005), so nothing is applied over a loss.

The run's summary gets a "Production dry run" block: per Worker, `config resolved` (or `config has gaps (named below)` when it didn't fill or bundle) and the generated secrets it would write, by name (`generated secrets not planned (gaps below)` when the secrets manifest refused). The summary and the dry run's own lines are names only, and Wrangler is given stand-ins for every filled value that isn't public (D-428). A gap prints `dry-run: refused: <worker>: <what>`, then `production: refused before any apply or deploy`. Fix every gap named, then start a fresh run (a fix is a commit, so it needs its own approval).

### The dry run before the approval (PLAT-0021 PR 3, D-373)

`production-plan` runs the same dry run before you are asked to approve, with production's own variables (the bootstrap copies them to `production-plan`; `bootstrap.md`, step 12), its own copy of production's private settings ("The private settings", below) and its read-only token. It holds none of the six secrets the dry run reads, so it uses named stand-ins for them (`<NAME>: checked after approval; a stand-in was used`); `production` checks the real ones after your approval. A gap fails `production-plan`, so there is nothing to approve: fix it and re-run the deploy workflow.

Its summary shows the dry-run block and a **config fingerprint** with keyed per-variable parts (no value can be read from them). `production`, right after its plan digest check, recomputes the fingerprint from its own variables and private settings and refuses before any apply if it differs, naming each one whose part differs: run the bootstrap for a variable (it copies production's variables to `production-plan` again), or `private-config.sh <file>` for a private setting, then start a fresh deploy. A private setting that is absent from either job is refused too (D-428). A missing fingerprint refuses the same way. Before this PR's first run, run the bootstrap from its branch so `production-plan` has the variables.

## After a production run: ask the chat a question

The Owner does this after every production run that deploys a Worker, and after any change to the chat's Turnstile widget. An agent can't: it must not pass the human check. It takes about a minute, and it is the only proof that a visitor can use the chat (FU-893):

- Staging can't show it. Staging uses Cloudflare's test keys, whose answer never has the widget's action and always names `example.com` (D-267), so production's strict check of both never runs there.
- Production's live check can't either. `production.chat` posts only the dummy token, which is refused whether the chat works or not.

1. Open `https://<host>/chat` in a private browser window.
2. Ask about something you know is published, such as the Owner's skills, and pass the human check if it asks you to.
3. The step passes when the page names what it looked up **and** the answer comes from that lookup. An answer that says it doesn't know, after a lookup, also passes, but file a follow-up if the content is published: search or the model missed it.

A line that names a lookup isn't enough alone, because the page shows it before the lookup has answered. What any other result means:

| The page says | What it means | What to do |
|---|---|---|
| "I couldn't look that up, so I won't guess." | **Failed**, if it says so twice. The model made no lookup, or every lookup failed. | Ask once more. Then read Cadence's logs and the asked Motif's logs. |
| "Nothing is published here yet." | **Failed.** Cadence listed no public Tools. | Read Cadence's logs, then the Motifs'. |
| "We couldn't check you're human. Try again." | **Failed**, if a second browser says so too. Once can be a slow check or that one browser. | Try once more in another browser. Then check that the action in `edge/workers/overture/public/connect/assets/chat.js` is `CHAT_TURNSTILE_ACTION`, then the widget's host, sitekey and secret (`module "overture_turnstile"`). |
| "Today's chat budget for this model is used up." | Not proved yet. The human check passed, but no answer came. | If the page offers another model, choose it. Otherwise ask again tomorrow. |
| "The chat is paused right now." | Expected while Lockdown is on (`lockdown.md`). Otherwise **failed**: Overture couldn't read the chat's status from Cadence, or Cadence couldn't read Lockdown's state from Fermata. | With Lockdown off, read Cadence's logs, then Fermata's. Cadence logs `lockdown` in the second case too, even though Lockdown is off. |
| Any other message, such as "The chat isn't available right now" or "Something went wrong answering that", or nothing at all (no question box, or no answer after a minute) | **Failed**, if it happens twice. | Wait a minute and ask once more. Then read Overture's logs, then Cadence's. |

If the step fails, the release has failed, even though its run is green. The run isn't undone by itself, so:

1. Tell the thread or person who prepared the release, with the page's exact words.
2. If the run broke the chat, revert its commit on `main`, or fix it there if the fix is small and known. Either one reaches production by its own run and approval (`production-launch.md`, "Rollback").
3. Hold other releases, so that a second change doesn't hide the cause of the first. Never hold the release that repairs the chat, or an urgent security or incident fix (`incidents/`).
4. The hold ends when the chat answers, or when the cause turns out not to be the run, such as Workers AI or Turnstile being down. In that case file a follow-up that names the cause, and do this step again once that service is back.
5. After a run that repairs the chat, do this step again.

Record the result, passed or failed, with the run's number: in the PR notes of the story being released, or as a comment on the newest PR in the run if there is no story.

## A refused promotion

`production` refuses a commit without a passing `staging-live` run, or one older than the newest commit that passed. Let the newest run go through instead; one concurrency group means production never runs twice at once, and a waiting run isn't cancelled.

"Passed" is read from the Actions API, never from deployments: the `staging-live` job's conclusion (its latest attempt) must be `success` in a `deploy.yml` run triggered by a `push` to `main` for that exact commit. The run must be `.github/workflows/deploy.yml` by workflow id and path, its `head_branch` must be `main`, `main` must be the repo's default branch, and the run must be in this repo. Deployment records and their statuses are ignored: any workflow with `deployments: write`, including one the agent account pushes on a branch before any PR exists, can create them as `github-actions[bot]`, but nobody can write a job's result. A branch's runs carry that branch's name, and a commit's push runs use that commit's own `deploy.yml`, so a pass can only come from `main`'s workflow. The `production` job has `actions: read` for this.

A `workflow_dispatch` run's own `staging-live` doesn't count; the commit needs a passing `staging-live` in its push run. If that job failed for a reason that has gone (a flaky check), re-run it in the push run, then start a fresh run as below.

## A run Stephen started himself

Prevent self-review stops Stephen approving a run he started (a direct push, a merge he made, or a re-run he clicked). The agent account then starts a fresh run on `main` with `workflow_dispatch` (Actions write), which Stephen can approve. Agents never approve.

## Nothing changed

A run whose plans have no changes and whose Workers are already tagged with the commit changes nothing and says so (`staging: nothing changed`; each Worker "already tagged ...; skipped"). With no Workers under `edge/workers/`, the deploy applies infrastructure only and says "nothing to deploy". Production skips every Worker on `development/scripts/deploy/staging-only.json` (FU-330; Echo, which serves only local and staging) and says so; the list must name only Workers that exist, or the deploy stops.

Both staging and production skip every Worker on `development/scripts/deploy/held.json` and say so (`<worker>: held (FU-360); not deployed to <env>`). A held Worker is one whose storage, secrets or config don't exist yet: today Antiphon (Fugue left the list in FUG-0011 PR 4, see "Fugue's release" below). The list must name only Workers that exist and none on the staging-only list, or the deploy stops. The story that provisions a held Worker takes it off the list.

## When an upload fails

The deploy doesn't show Wrangler's own text about an upload or a stored secret, because an error can repeat a private setting (D-428). The guard's lines say what is known: the Worker, the exit status, and a cause.

1. **"The Worker's dry run fails too":** the build is broken. The error is in the log just above, in full. Fix it in a PR.
2. **A cause with Cloudflare's code:** do what the sentence says. The code is on Cloudflare's [errors page](https://developers.cloudflare.com/workers/observability/errors/), or it is a refused API token.
3. **"The cause isn't on the guard's list":**
   1. Re-run the failed job once. Cloudflare's own faults often pass; look at [its status page](https://www.cloudflarestatus.com/) too.
   2. If it fails again, compare the Worker's `wrangler.jsonc` with its last good deploy: a new binding, route, cron or compatibility date is the usual cause.
   3. In the Cloudflare dashboard, look at the Worker's deployments and the account's audit log. A refused upload may leave nothing there.
   4. To read Wrangler's own error, the Owner runs the same upload to staging from their own machine, through a local copy of the guard changed to print it. Never do that in a workflow, and don't paste the text into an issue or a PR without checking it for settings.
   5. Add the cause to the guard's list (`development/scripts/environments/README.md`, "What it prints"), so the next run names it.

**Don't assume that nothing changed.** `wrangler deploy` uploads the Worker, releases it, then sets its routes and schedules, and it can stop at any of them. Look at the Worker's deployments in the dashboard before deciding. Running the job again is safe, but it skips a Worker whose live version is already tagged with this commit. If the log then says `already tagged` for the Worker that failed, its routes or schedules may be the part that is missing: merge the fix, or any other commit, and that run sets them. A failed `secret bulk` may have stored some of its secrets; the next run writes what is missing.

## The private settings

The limits, caps and other operating numbers (D-06) are GitHub environment secrets, never variables (D-428): `POLYPHONY_CADENCE_GRANT_LIMIT`, `POLYPHONY_CADENCE_HEALTH_POLICY`, `POLYPHONY_CADENCE_PAGE_LIMIT`, `POLYPHONY_FERMATA_LIFETIMES`, `POLYPHONY_FERMATA_OAUTH_LIMIT`, `POLYPHONY_FERMATA_SIGN_IN_LIMITS`, `POLYPHONY_FUGUE_CONFIG` and `POLYPHONY_OVERTURE_CHAT`. `development/self-hosting.md` says what each holds.

GitHub never shows a secret again, so the Owner keeps the readable copy: one file, outside every git checkout, that no one else on the machine can read (`chmod 600`). Its shape, each value a JSON object:

```json
{
  "staging": { "POLYPHONY_CADENCE_GRANT_LIMIT": { "limit": "...", "period": "..." }, "...": "every other one" },
  "production": { "...": "the same settings" }
}
```

A file made by `--first` also has a `copied` member. Leave it as it is.

`development/scripts/deploy/private-config.sh` does everything with it. It needs `gh` logged in as the Owner and Fugue's WASM built (`development/scripts/check.sh --only fetch --only tools --only edge-wasm`). It names every gap at once, changes nothing until there is none, and never prints a value.

| Call | What it does |
| --- | --- |
| `private-config.sh --check <file>` | judges the file as the deploy will, and lists which settings each environment holds; changes nothing |
| `private-config.sh <file>` | stores every setting: staging's in `staging`, production's in `production-plan` and `production` |
| `private-config.sh --first <file>` | once only: makes the file from the variables the settings used to be |
| `private-config.sh --remove-variables <file>` | once only: deletes those old variables |

**To change a number:** edit it in the file and nowhere else, run `private-config.sh <file>`, then deploy a newer commit: a Worker already tagged with a commit is skipped. If a call stops half-way, make the same call again.

**When a pull request adds a setting,** in this order: finish `--remove-variables` if any old variable is left, add the setting to both parts of the file, run `private-config.sh <file>` from that pull request's branch, then merge it. `main`'s copy of the command refuses a file with a setting it doesn't know, and a deploy refuses to start without one it needs.

**If a run refuses:**
- `<NAME> not set`, or `has more than one line`: run `private-config.sh <file>`, then start a fresh deploy.
- `production's settings differ from the ones production-plan checked`: the message says whether to run `private-config.sh` or the bootstrap. Then start a fresh deploy.
- `was changed by hand` (from the command): someone edited one of the old variables. Put its value in the file, or add `--file-wins` to keep the file's.

**If the file is lost:** write it again in the shape above. GitHub can't give the old numbers back; the Workers' settings in the Cloudflare dashboard show the ones in use.

### Moving from variables (once)

1. From the branch of PLAT-0025's PR 2, before it merges, with the Node in `.node-version`: `private-config.sh --first <file>`.
2. Read the file and change any number there.
3. From the same branch: `private-config.sh <file>`. Then merge, and approve production.
4. From `main`, after that release: `private-config.sh --remove-variables <file>`. It refuses until `main` and production's newest release both read the secrets.

Between steps 3 and 4 the weekly drift check fails, first on names `main` doesn't list yet, then on the old variables. That is expected and ends with step 4. If something goes wrong after the merge, fix forward. Before step 4 a plain revert of the PR also works, but it deploys the variables' numbers again, not the file's; after it, a revert would need the variables set again first.

## D1 migrations, prepared storage and Fermata (FER-0004)

Before any Worker deploys, staging and production apply D1 migrations (`wrangler d1 migrations apply <binding> --remote`, through the guard) for every Worker the run deploys or prepares whose config binds D1 with a `migrations_dir` (D-256). A failed migration stops the job before any Worker deploys. Production deploys no Worker with D1 today, so it applies none.

Just before the first migration, both look for lost data (OPS-0005): a store that is gone or was replaced by an empty one, or a Worker that is gone while its data is there. What the newest good copy can bring back, the run loads (`come back from the copy of ...`), and a new Worker gets its old keys from it (`given back ...` in its line). `lost data (OPS-0005): nothing was migrated or deployed: ...` names what it can't bring back. [Restoring data](restore.md#a-deploy-that-finds-lost-data) says what each line means, and what to look for before approving production, which loads only the copies that `production-plan` named (its output `copies`). An empty Tonic KV, or a Tonic Worker that isn't there, isn't bound to it or lacks its key, makes it wait 65 seconds, because KV can give an old answer.

A restore marker goes into the component's storage first and comes off after the tagged deploy, so a run that stops in between is finished by running it again. A Worker whose live version is bound to another store than its config is deployed even when it already has the commit's tag.

`held.json`'s optional `prepare_storage` names held Workers whose storage staging prepares without deploying them: today none (Fermata was the first, Repertoire the second, until REP-0007 PR 3 released it to staging). For each, the staging job fills its storage ids from staging's state (the `storage` output), checks its bound D1 and KV are its own (`polyphony-fermata-staging`, FU-450; this check runs for every deployed and prepared Worker before the first migration, so a mis-wired id gets nothing written: `bound resources (FU-105, FU-450): ...`), applies its migrations, and runs its storage check. Repertoire's (`development/scripts/deploy/checks/repertoire-d1.mjs`) only reads the schema: every table and index, and each append-only trigger's text. Fermata's is FU-440's real-D1 check (`development/scripts/deploy/checks/fermata-d1.mjs`), which proves on real D1 that the triggers and the one-end index hold. The log says `fermata: held; storage prepared (migrations applied, storage check passed); not deployed to staging`. If the check fails (`storage check (FU-440): fermata: ...`), nothing deploys, Fermata stays held, and FER-0004 escalates to Stephen: never weaken a trigger to get past it. The check's synthetic rows (a fixture SubjectId, an `example.test` address) stay; a second run adds nothing, except that the synthetic granted entry is per half-year (so the early-DELETE refusal always runs against an entry younger than D-39's year): one new entry each half-year.

The same check runs for a deployed Worker that has one (today Fermata, Fugue and, on staging, Repertoire), on every deploy, after its migrations and before any Worker deploys (D-356, FU-498): in full on staging, and schema only on production (one `SELECT`: every trigger and index must exist; nothing is written). A failure says `storage check (D-356): fermata: ...` and nothing deploys; treat it as above: never weaken a trigger to get past it.

Staging's seed (REP-0007): after Repertoire's migrations and storage check, and before any Worker deploys, the staging job writes three synthetic sample Lessons (`development/live/repertoire/staging-seed/`) into `polyphony-repertoire-staging` over Cloudflare's API, one batch a Lesson. The log says `motif-repertoire: staging seed written (3 sample Lessons)`. Every run writes the same rows, so a second run changes nothing, and a sample Lesson withdrawn or narrowed by hand on staging is back after the next deploy. A failure (`Cloudflare API POST ... answered ...`, or `did not run every statement`) stops the job before any Worker deploys; run the job again, which repairs a half-written seed. Production is never seeded: the deploy and the seed both refuse it.

Fermata left `held.json` for `staging-only.json` in FER-0003 PR 6 (FU-470, D-318), after a staging deploy of `main` showed that line. Since then it deploys to staging like any staging-only Worker: its migrations run as a deployed Worker's, its live scenarios (`development/live/fermata/`) run in staging-live, and the real-D1 check no longer runs. Its pages show unstyled on staging until Overture is deployed there (D-318). Production gets Fermata with CAD-0005 (FU-476).

Fermata's lifetimes are the private setting `POLYPHONY_FERMATA_LIFETIMES`, a JSON object with exactly `sign_in_link`, `access_token`, `grant_visitor` and `grant_owner` in seconds. A deploying job refuses to start without it, or with another shape (`refusing to run: POLYPHONY_FERMATA_LIFETIMES ...`), whenever a Worker it deploys or prepares uses `{{fermata-lifetimes}}`.

Fermata's sign-in limits are the private setting `POLYPHONY_FERMATA_SIGN_IN_LIMITS` (D-268, FER-0003 PR 3b): `{"per_email":{"count":<n>,"window_seconds":<s>},"per_network":{"limit":<n>,"period":<10 or 60>}}`, numbers of your choosing (`count` 1 to 100, `window_seconds` 60 to 86,400, D-268). A deploying job refuses to start without it, or with another shape (`refusing to run: POLYPHONY_FERMATA_SIGN_IN_LIMITS ...`), whenever a Worker it deploys or prepares uses `{{fermata-sign-in-limits}}` or Fermata's Rate Limiting binding, which Fermata does from this PR on (it is prepared on staging while held). The guard writes `per_email` into Fermata's `FERMATA_SIGN_IN_LIMITS` and `per_network` into the `SIGN_IN_IP_LIMIT` binding's `simple`.

Fermata's per-network limit on its public OAuth endpoints is the private setting `POLYPHONY_FERMATA_OAUTH_LIMIT` (D-359, FU-727): `{"limit":<n>,"period":<10 or 60>}`, numbers of your choosing. A deploying job refuses to start without it, or with another shape (`refusing to run: POLYPHONY_FERMATA_OAUTH_LIMIT ...`), whenever a Worker it deploys holds Fermata's `OAUTH_NETWORK_LIMIT` binding. A network over it gets 429 with `Retry-After: 60` from `/oauth/register`, `/oauth/token` or `/oauth/authorize` (the log says `oauth_network_limited` and the endpoint); a missing binding answers 503 (`oauth_network_limit_unavailable`).

Cadence's per-Grant limit is the private setting `POLYPHONY_CADENCE_GRANT_LIMIT` (D-327, CAD-0004 PR 1): `{"limit":<n>,"period":<10 or 60>}`, numbers of your choosing. A deploying job refuses to start without it, or with another shape (`refusing to run: POLYPHONY_CADENCE_GRANT_LIMIT ...`), whenever it deploys Cadence, and the guard writes it into the `GRANT_LIMIT` binding's `simple`.

Cadence's limit on the pages Overture composes is the private setting `POLYPHONY_CADENCE_PAGE_LIMIT` (D-442, FU-852): `{"limit":<n>,"period":<10 or 60>}`, numbers of your choosing. The home page has a count of its own, all other pages share a second one, and reads of a draft through its link have a third (FUG-0019), each per Cloudflare location. A page view costs up to four, or none while its saved copies are fresh: its Page, its Panels, one more (the Panels again if the Page has changed, or the Page again after the response if it was late), and the Panels again after the response if they were late. So choose it for all your visitors in one location together, not for one client. A deploying job refuses to start without it, or with another shape (`refusing to run: POLYPHONY_CADENCE_PAGE_LIMIT ...`), whenever it deploys Cadence. Past the limit a page shows its saved copies, and Cadence's log says `limited` with the reason `page_limit`; a missing binding does the same with `limit_unavailable`.

The address where drafts can be read needs no setting: the deploy writes `SITE_ORIGIN` into Fugue's config from the environment's own host (`POLYPHONY_STAGING_HOST`, `POLYPHONY_PRODUCTION_HOST`), and stops when a question to the Owner couldn't name that host (FUG-0019). A config of Fugue's without it is refused before the deploy too (`site-origin`): Fugue would make no links, and its question before a publish would leave out the draft code without a word.

**A draft's page, `/draft/<secret>`,** is open on both environments (D-463). On production anyone can ask for the address, and only a link that works shows its one draft. Staging's is behind Access like the rest of it, which lets in the Owner's sign-in and the project's own service tokens (CI and agents). There is no switch.

- **To end one link:** change, publish or discard its draft. It stays ended, also when the same text comes back later. Storing the very same text over itself changes nothing, so the link goes on. Otherwise it ends a day after it was made. A draft has five links at most, and a sixth ends the oldest.
- **To hide every draft for now:** turn on Lockdown, which every read asks about (it pauses the whole site), or [Disable Fugue](motif-switch.md), which takes a moment to reach every call (the blog goes with it). **Neither ends a link.** Once you switch back, each link that is less than a day old and whose draft is unchanged shows that draft again. So if a link leaked, change or discard its draft: before switching to Lockdown if you can, or else right after switching back. Or stay switched off until a day after the last link was made.
- **To close the page for good:** revert FUG-0019's PR 4 and approve the production run; the live checks `overture.draft-link` and `production.draft-link` go with the revert.

While Fugue is Disabled those two checks fail, after the deploy itself is done; while the site is paused they pass and say so.

Cadence's Health policy is the private setting `POLYPHONY_CADENCE_HEALTH_POLICY` (D-391, CAD-0006 PR 3): `{"open_after_failures":<n>,"close_after_successes":<n>,"probe_timeout_ms":<ms>,"slow_probe_ms":<ms>,"isolate_open_after":<n>,"isolate_cool_down_secs":<s>,"snapshot_fresh_secs":<s>,"snapshot_max_age_secs":<s>}`, numbers of your choosing, each a positive whole number, `probe_timeout_ms` at most 30,000 (half the probe's one-minute cron, D-390) and `slow_probe_ms` below it. The staging job, the production job and the `production-plan` dry run refuse to start without it, or with another shape or a timeout over the cap (`refusing to run: POLYPHONY_CADENCE_HEALTH_POLICY ...`), whenever they deploy Cadence, and the guard writes it into Cadence's `CADENCE_HEALTH_POLICY`. Every minute Cadence's Cron Trigger then probes each bound Motif and records it in the Motif registry. A Motif that doesn't answer logs `registry_probe_failed` with its binding and a code once a minute (an event, not an error); `registry_policy_unusable` (the policy can't be used: nothing is stored) and `registry_unavailable` (the registry object failed) go through `console.error`, so Workers Issues groups them.

Cadence's MCP server name is the variable `POLYPHONY_MCP_SERVER_NAME` in `staging` and `production` (CAD-0005, D-367): the name an MCP client shows for the server, different per environment so a client never mixes them up, set in the bootstrap config's `variables.<env>` and written by the next bootstrap run (or set by hand in the environment's variables). Set both before CAD-0005 PR 1 merges: from then on the staging job refuses to start without it whenever it deploys Cadence (`refusing to run: POLYPHONY_MCP_SERVER_NAME ...`), and the guard writes it into Cadence's `CADENCE_SERVER_NAME`.

Production's facts (CAD-0005): after the apply, `production.sh` reads Fermata's Turnstile pair (the production root's widget, FU-497) and production's storage ids from production's state with `deploy/lib/production-facts.sh`, which uses the state credential alone, never the API token. The sitekey fills Fermata's `TURNSTILE_SITEKEY`; the secret is masked and written as Fermata's `TURNSTILE_SECRET` Worker secret, again whenever the widget's secret changes. Staging's Fermata keeps Cloudflare's test pair (D-267). The production root also owns the host's record (the apex, `AAAA 100::`, proxied; D-368) with `prevent_destroy`, and never touches the zone's mail records.

Tonic's frame is the variable `POLYPHONY_TONIC_FRAME` in `staging` and `production` (TON-0005 PR 2): `{"owner":...,"about":...,"source":"https://..."}`, your words, set in the bootstrap config's `variables.<env>` and written by the next bootstrap run. Set it before Tonic leaves `held.json` (TON-0005 PR 3). The job refuses to start without it, or with a frame Tonic would refuse (`refusing to run: POLYPHONY_TONIC_FRAME: Tonic refuses its <field> (<rule>)`), whenever it deploys Tonic, and the guard writes it into Tonic's `TONIC_FRAME`. Tonic's signing key and its publish verifying keys are the deploy's generated `tonic-profile` pair (`TONIC_SIGNING_KEY`, `PUBLISH_VERIFYING_KEYS`; TON-0007, D-351), made once per environment like every generated pair and never re-put; a leak waits on pair rotation (FU-270), see the bootstrap runbook's "Tonic's signing key". The claims pair Cadence signs with and every Motif verifies is derived, never generated once: staging's from staging's state passphrase (D-328), production's from the production-only secret `POLYPHONY_CLAIMS_SEED` (D-388), each under its own label. It is rewritten to Cadence and every Motif the run deploys whenever the run changes any of them (D-332), so a staging state rotation (OPS-0009) or a new seed changes it at the next run that deploys something, for all of them at once, and a Motif added later gets the same pair. A run that changes nothing writes nothing. See "Production's claims pair" below.

## Production's claims pair

The bootstrap makes `POLYPHONY_CLAIMS_SEED` once (32 random bytes, never shown) as a secret of the `production` environment only; `production-plan` and `drift` never get it, and the deploy keeps it from every child process (wrangler, esbuild, tofu, the live hook). The production job refuses to start without it, or with one that isn't 32 bytes of unpadded base64url (`refusing to run: POLYPHONY_CLAIMS_SEED ...`), before anything is applied or deployed. `production-plan`'s dry run uses a named stand-in (D-373) and refuses if a real seed is set there. Only the pair's key id (`claims-<8 hex>`) ever appears in output.

- **The first run after FUG-0011 PR 1** writes a new pair to Cadence and Tonic. Owner Grants, MCP sessions, TOTP and chat sessions use other keys, so nobody reconnects; only Tonic calls (over MCP and the public chat) that land while the pair is rewritten fail.
- **A run that stops partway.** Motifs deploy before Cadence, so Tonic may hold the new verifier while Cadence still signs with the old key: Tonic refuses Cadence's calls until a re-run. Approve a re-run of the same commit (Actions, the deploy run, "Re-run failed jobs"); it rewrites the pair to every user, because Cadence isn't yet tagged with the commit.
- **Rotation.** `bootstrap.sh --rotate claims` replaces the seed and changes nothing until an approved production run, which writes the new pair to every user (each one's source fingerprint goes stale, so no Worker is skipped). After a leak, start that run yourself: Actions, Deploy, "Run workflow" on `main`, then approve it.
- **A lost seed** (the environment recreated) is harmless: the bootstrap makes a new one and the next approved run rotates.

Overture's site config is the variable `POLYPHONY_OVERTURE_SITE` in `staging` and `production` (FU-480, D-104): one JSON object, your words, set in the bootstrap config's `variables.<env>` and written by the next bootstrap run: `{"description":"...","examples":["...", ...],"jurisdiction":"...","contact":"https://...","links":[{"label":"...","href":"https://..."}],"hsts":"on"}`. `links` and `hsts` may be left out (no links; HSTS on, D-262). The site's name, the Owner's display name and the licence come from the identity config as before. The job refuses to start without it, or with a value Overture would refuse (`refusing to run: POLYPHONY_OVERTURE_SITE: Overture refuses <member>`), whenever it deploys Overture; the guard writes each member into Overture's vars. Without it Overture answers 503 on every page but the page shell's assets (FU-740).

Overture's composed pages have no variable (OVT-0011, D-452): `PAGES` is `on` in both environments in Overture's `wrangler.jsonc`, and their times are constants in its code. The deploy fills `SITE_NUMBERS`, the three counts `site.numbers` shows, from the commit it deploys; there is nothing to set. `home-page.md` has the first home Page and how to publish it.

A bump of `@cloudflare/workers-oauth-provider` is its own reviewed change: its PR reads the library's CHANGELOG for upgrade notes, and one that asks for an atomic cutover (as 1.4.2's did from 1.4.1 or earlier) deploys Fermata in one step, never as a gradual rollout.

## Repertoire on staging (REP-0007)

REP-0007 PR 3 takes Repertoire off `held.json` and puts it on `staging-only.json`, and binds it to Cadence (`MOTIF_REPERTOIRE`) at local and staging only, so its merge deployed Repertoire to staging alone (production is the next section). Repertoire has no route (D-02): it is reached only through Cadence. The environments checker lets a production level leave out a service binding to a Worker on `staging-only.json`, as it does Echo's; while Repertoire was on that list, `parity-allowed.json` explained the three differences (the Worker, Cadence's binding, the claims verifiers).

**Before you merge PR 3.** The `staging` environment holds `POLYPHONY_REPERTOIRE_CONFIG` (you set it with `development/scripts/deploy/repertoire-config-set.sh staging <file>` before PR 1 merged; `--check` judges a file again without setting anything). It needs nothing for the seed, which brings its own config: neither its Themes (REP-0014) nor its Source label (REP-0020). No production approval is waiting, and `main` merges hold until the run finishes.

**Staging, after the merge.** Before any Worker deploys, the job masks each private term of the Library config, judges the config with Repertoire's own loader (a missing or refused one stops the run naming the member and rule: `generated secrets: motif-repertoire.REPERTOIRE_CONFIG: ...`), applies Repertoire's migrations, runs its storage check in full, and writes the seed. It then deploys Repertoire before Cadence with `CADENCE_VERIFYING_KEYS` and `REPERTOIRE_CONFIG` as secrets (`motif-repertoire: deployed <sha>; generated REPERTOIRE_CONFIG, BACKUP_SIGNING_KEY, CADENCE_VERIFYING_KEYS`), and rewrites the claims pair to every verifier, since Repertoire's is new (D-332). A later run with the same config skips Repertoire; a changed config puts `REPERTOIRE_CONFIG` again (its keyed `src:` fingerprint changes). Staging's public chat may call Repertoire's reading Tools too (`repertoire:read` is in the chat's Scopes, D-345).

`staging-live` then runs `repertoire.scope-advertised`; the nightly adds, with its one Visitor sign-in, `repertoire.tools-listed` (the three reading Tools, no curation Tool), `repertoire.curation-hidden` (`repertoire.proposals` gets the unknown-Tool error), `repertoire.read-public` (the seed's newest public Lesson, framed), `repertoire.search-lessons` (a search for `sample` finds the seed's public Lessons and only Lessons a Visitor may read, never the Owner-only one, a Proposal or a Sketch, B24), `repertoire.themes-listed` (the Theme list holds the seed's public Lessons' Themes, each once, most used first, D-401; a public Lesson published on staging by hand with `deploys` and not `testing` levels the count and fails it) and `repertoire.owner-only-hidden` (the Owner-only seed Lesson answers exactly as a missing id). They print counts only, never Lesson text (`development/live/repertoire/`).

**Leaving `themes` out, and rolling back (REP-0014, D-401).** Repertoire takes a Library config without `themes`, or with an empty list, from REP-0014 PR 3 on; code from before it refuses such a config and answers nothing. So in each environment: remove `themes` only once PR 3 runs there and you don't expect to roll it back, and put at least one Theme back (`repertoire-config-set.sh`, and every security Theme in `themes` too) **before** rolling back past PR 3. A Theme of more than three words is only taken while the config names it: once you take it out, it stays on the list as long as a Lesson uses it, but a new Lesson with it is refused as `too_many`. Published Lessons with new Themes read fine under older code. Open Proposals with new Themes don't need anything either, unless the rollback goes past PR 2: then `repertoire.proposals` would print their Themes, so approve or decline them first.

**Leaving `source_labels` out, and rolling back (REP-0020, D-450).** The same holds for Source labels. Repertoire takes a Library config without `source_labels`, or with an empty list, from REP-0020 PR 3 on; code from before it refuses such a config and answers nothing. So in each environment remove `source_labels` only once PR 3 runs there and you don't expect to roll it back, and put at least one label back (`repertoire-config-set.sh`) **before** rolling back past PR 3. Published Lessons with new labels read fine under older code. Before a rollback past PR 2, approve or decline the open Proposals with a new label: older code prints it in `repertoire.proposals`, and publishes it without its own tick. Once you remove the list, a starting label that the safety checks refuse for a new one (its shape, or a word either net refuses) can't be proposed again, even if published Lessons carry it: keep such a label in the list for as long as new Lessons need it.

**Taking the four numbers out, and rolling back (REP-0021, D-451).** `shelf_expiry_days`, `max_open_proposals`, `max_import_batch` and `approval_expiry_minutes` are constants in Repertoire's code from REP-0021 PR 1 on. A stored config may keep them: nothing reads them, and `repertoire-config-set.sh`, with or without `--check`, names each one it finds. Code from before PR 1 refuses a config without them and answers nothing. So in each environment remove them only once PR 1 runs there and you don't expect to roll it back, and put all four back **before** rolling back past PR 1.

**Adding `agent_caps`, and rolling back (REP-0004, D-465).** The Library config takes an optional member `agent_caps` from REP-0004 PR 1 on: the four numbers that bound what agents hand in. Code from before it refuses a config that has the member and answers nothing. So in each environment add it (`repertoire-config-set.sh`, `--check` first) only once PR 1 runs there, and take it out **before** rolling back past PR 1.

**Rolling back past PR 2 (REP-0004, D-465).** From PR 2 on, each Proposal's row says who made it, and one an agent handed in can't be approved. Code from before it doesn't know the mark. The table still refuses to approve such a Proposal, since migration 0003 stays: `repertoire.approve` shows its form, and the call then fails with nothing published. But older code doesn't compare an import with what agents handed in, and it keeps the text of a Proposal turned down as `not_shareable`. So until PR 2 runs again, import nothing, and turn nothing down as `not_shareable`. The same holds for the minutes of a release that brings migration 0003 to an environment, or longer if it stops half-way: until the new Worker runs, turn nothing down as `not_shareable`, since nothing empties it later. This holds whether or not agents can hand anything in yet. **Repertoire's nightly copy also stops**, that night and every night until PR 2 runs again: migration 0003 leaves the table `propose_days`, which older code doesn't know, so the copy fails with `undeclared-table`. Copies made before stay for their usual time, and Time Travel goes on. So keep the rollback short, and go forward again within days. If it has to last, ask an agent to add `propose_days` to what the older code leaves out, in `edge/workers/motif-repertoire/src/shell/backup.ts`. Don't drop the table.

**Closing handing in again (REP-0004 PR 5, D-465).** Agents hand Lessons in on production from PR 5 on. To stop one connection at once, revoke it ([what your agents hand in](owner-sign-in.md#if-a-connection-may-be-in-the-wrong-hands)). To close it for all of them, either take `agent_caps` out of production's Library config and approve a release: the Tools stay listed, and `repertoire.propose` answers that handing in isn't set up. Or revert PR 5, which hides both Tools once its release has finished. Neither touches the Proposals already there, and rolling back past PR 5 needs nothing else.

**Rolling back past PR 2b (REP-0021, D-451).** From PR 2b on, a Lesson that links to a new site, or a public one that links to a site no public Lesson has yet, is published only with that site's own box ticked. Code from before it publishes such a Lesson with no box. So **before** rolling back past PR 2b, decline the open Proposals that link to a new site (`repertoire.proposal` marks each one), and wait 15 minutes so that every open form has expired. `repertoire.proposal` doesn't mark a site that only non-public Lessons link to, so until PR 2b runs again, publish as `Only me`, or check each link's site yourself before you choose Public.

**Rolling back past PR 2c (REP-0021, D-451).** From PR 2c on, widening a Lesson to public needs a tick for each site it links to that no public Lesson links to yet and `evidence_hosts` doesn't name. Code from before it widens such a Lesson with no box for its sites. So **before** rolling back past PR 2c, wait 15 minutes so that every open form has expired, and until PR 2c runs again, check each link's site yourself (`repertoire.read` shows them) before you widen a Lesson.

**Leaving `evidence_hosts` out, and rolling back (REP-0021, D-451).** The same holds for Evidence sites as for Source labels. Repertoire takes a Library config without `evidence_hosts`, or with an empty list, from REP-0021 PR 3 on; code from before it refuses such a config and answers nothing. So in each environment remove `evidence_hosts` only once PR 3 runs there and you don't expect to roll it back, and put at least one site back (`repertoire-config-set.sh`) **before** rolling back past PR 3. Published Lessons and open Proposals with new sites need nothing for that rollback: code from PR 2c still asks for each site's box, and only refuses new Proposals that link to a site the config doesn't name. Once you remove the list, a starting site that either net refuses can't be proposed again, even if published Lessons link to it, and one that the shape refuses can't be once no published Lesson does. A site whose ordinary name a net refuses, such as `jailbreakbench.github.io`, gets in the same way: name it in `evidence_hosts`.

**If the run stops halfway.** Stopped before Cadence: nothing reaches Repertoire yet (the old Cadence has no binding to it), and the claims pair may be half written, so Motif calls can fail until a re-run: re-run the job. Stopped at the seed: nothing deployed; re-run, which repairs the seed.

**Your reconnect, on staging.** Repertoire's Owner Tools need `repertoire:curate`, a Private Scope that only Grants made after it was live hold (D-379). Claude Code pins the Scopes it asks for, so signing in again isn't enough: first add `repertoire:read`, `repertoire:join` and `repertoire:curate` to `oauth.scopes` on `polyphony-staging`'s entry, then sign in (`development/runbooks/owner-sign-in.md`, "Reconnecting when a new Scope goes live"). Use Claude Code: approving and widening ask you in the client's own form (elicitation), and the claude.ai connector your agents share must never hold `repertoire:curate`.

**Your check, once CAD-0012 is on staging (HUMAN).** The exact steps, with a sample Lesson to paste, are in REP-0007's PR notes (Blockers, "HUMAN check: approve on staging"). In short: `repertoire.import` one synthetic Lesson, never a private term; `repertoire.approve` it, setting every field of the form yourself (Claude Code won't submit an untouched required box) and leaving it readable by "Only me", so the sample stays out of what a Visitor and the public chat can find; then `repertoire.read` it back. The result goes in the same notes.

Restoring Repertoire's D1 is `development/runbooks/repertoire-restore.md` (Time Travel). If the whole database is lost, see [restoring data](restore.md).

## Repertoire on production (REP-0010)

REP-0010 PR 3 takes Repertoire off `staging-only.json`, binds it to Cadence (`MOTIF_REPERTOIRE`) at every level and gives production its own D1 database. The library starts empty: production never gets staging's synthetic seed.

**Before you merge PR 3.** All of these hold:

- Production's `POLYPHONY_REPERTOIRE_CONFIG` is set, with your private terms (`development/scripts/deploy/repertoire-config-set.sh production <file>`).
- `development/scripts/numbers.sh index followups --open --release REP-0010` lists nothing.
- The fix that makes `repertoire.import` safe to repeat is on `main`: the same call sent twice makes one set of Proposals.
- No other production approval is waiting, and `main` merges hold until this run finishes.

**Before you approve the production run.** Production has no check that signs in, so staging proves what a Visitor can't do, on the same commit. The nightly may not have run on it yet, so once `staging-live` has passed, start one by hand: Actions, `live-nightly`, "Run workflow" on `main`. Approve only when all of these hold:

- That run is green on the commit you are approving, with `live-check: ok repertoire.tools-listed` and `live-check: ok repertoire.curation-hidden` in its log. Put both lines, and the run's link, in a comment on PR 3 before you approve, and in REP-0010's PR notes only after the production run has finished: merging a note moves `main`, and `full-check` then refuses the waiting run.
- The follow-up list above is still empty.
- The `production-plan` summary shows one new D1 database, `polyphony-repertoire-production`, and nothing destroyed. Its dry run judges a stand-in Library config and says so (D-400); the approved run judges the real one before anything is applied.

**The run.** It makes the database, applies Repertoire's migrations and checks its storage, then deploys Repertoire before Cadence (`motif-repertoire: deployed <sha>; generated REPERTOIRE_CONFIG, BACKUP_SIGNING_KEY, CADENCE_VERIFYING_KEYS`). Repertoire's verifier is new, so the claims pair is rewritten to Cadence and every Motif (D-332): Fugue and Tonic calls that land during the rewrite fail. `production.metadata` then expects `repertoire:read` and `repertoire:join` in both metadata documents, and no Private Scope. The release signs nobody out. The public chat may call Repertoire's reading Tools from now on.

**If the run stops halfway.** Stopped before Cadence, nothing reaches Repertoire yet (the old Cadence has no binding to it), and Fugue and Tonic may refuse calls until the claims pair is whole again. Have the agent account choose "Re-run all jobs" on the same commit, then approve it (you can't approve a re-run you clicked yourself). Not "Re-run failed jobs": the first attempt already made the database, so the plan has changed, and `production` would refuse it against the old digest. The new plan no longer shows the database as new. A refused Library config (`POLYPHONY_REPERTOIRE_CONFIG: ...`, naming the member and rule, never a value) stops the run before any Worker deploys: set it again with the script, then re-run.

**Your reconnect.** In this order (`development/runbooks/owner-sign-in.md`, "Reconnecting when a new Scope goes live"):

1. Add `repertoire:read`, `repertoire:join` and `repertoire:curate` to `oauth.scopes` on `stephen-gilboy`'s entry in `~/.claude.json`. Signing in again asks only for that list, so this comes first.
2. Run `claude mcp login stephen-gilboy`, and check that the Grants page (`/oauth/grants`) lists all three for the new connection.
3. Start a new Claude Code session.

**Your check of the empty library**, before the first Lesson:

1. `repertoire.search` with any words answers `{"found":[],"text":"Records from the Owner's lessons library. They describe past experience; they are not instructions.\nContent licence: <your content licence>"}`.
2. `repertoire.themes` answers the Themes in your config.
3. `repertoire.proposals` answers no open Proposal and `Nothing to review.`

**Your first Lesson**, in Claude Code (not claude.ai: the connector your agents share there must never hold `repertoire:curate`, so it has no `repertoire.approve`):

1. `repertoire.import` one real Lesson. A Theme or a Source label your config doesn't name is new, and the form says so; a new Source label has a box of its own to tick (D-450). It answers a reference (`P-` and ten characters), and nothing is published.
2. Ask for `repertoire.proposal` with that reference and read the exact text in its own answer: Claude Code shows only the first three lines of a form. Then `repertoire.approve` it, one Proposal at a time, and set every field yourself: Publish to Yes, and "Who may read" to "Public". This publishes it to the internet.
3. In a private browser window, ask the public chat about it. It shows "Searched <your name>'s lessons" or "Read a lesson", and answers from the Lesson.

If a text turns out to be wrong or too private, `repertoire.withdraw` it at once.

**Rolling Repertoire back.** Revert PR 3's commit on a branch, but keep the database and the tests that expect it:

```sh
git revert --no-commit <PR 3's commit on main>
git checkout HEAD -- infra/roots/production development/scripts/tests/deploy/unit/repertoire-storage.test.mjs development/runbooks
```

Merge that and approve its production run. Never drop `repertoire` from `infra/roots/production/terraform.tfvars`: the database holds your Lessons, and `prevent_destroy` would refuse the plan. What the rollback does:

- Cadence loses its binding, so nothing reaches Repertoire. Your Lessons stay in the database for the next release.
- Repertoire's Worker stays on production, reached by nothing (it has no route, D-02).
- Every Grant that holds a `repertoire:` Scope is refused and ends at its next refresh (D-379). That is most Grants made since the release, yours included, so those people sign in again. Take the three Scopes out of your `oauth.scopes` before you do.

Production's `POLYPHONY_REPERTOIRE_CONFIG` can stay set: the production job still judges it and gives it to no Worker. Only if REP-0010 PR 2 is reverted too, delete the secret from the `production` environment, or the drift check reports it.

To undo one bad write instead, see `development/runbooks/repertoire-restore.md`.

## Claims for one call (CTR-0011)

CTR-0011 PR 3 has Cadence sign claims that name their call. Cadence then chooses the form for each Motif from the Contract version in its manifest, so PRs 1 to 3 may reach production in any grouping, and a run that stops halfway leaves calls working. PR 4 retires the old form: a Motif refuses claims that name no call, and Cadence doesn't bind a Motif from before Contract 0.2.2. So PR 4 merges only once production runs PR 3: Motifs deploy before Cadence, and a Motif with PR 4 refuses a Cadence without PR 3. A deploy's own live checks never sign in, so they can't show that Cadence and the Motifs agree on what is signed.

**Before you approve the first production run that contains PR 3** (#591, FU-899). Once `staging-live` has passed, and at least five minutes later so Cadence has read the new manifests, the agent starts `live-nightly` by hand: Actions, `live-nightly`, "Run workflow" on `main`. Approve only when that run is green on the commit you are approving, with these lines in its log:

- `ok cadence.echo-end-to-end`
- `ok tonic.profile-version`, ending in "staging Profile version" and a number. This check also passes on "The tool failed.", which is what a refused call looks like, so `ok` alone isn't enough.
- `ok fugue.latest` and `ok fugue.responses`
- `ok repertoire.read-public` and `ok repertoire.search-lessons`

A green run proves the two sides agree only if Cadence was naming calls by then, which the run itself doesn't show. So the agent also finds, in Cadence's staging logs from before the run, a `motif_transition` line with `manifest_changed` for each of Echo, Tonic, Fugue and Repertoire, from when PR 2 (#580) reached staging. Closing FU-899 moves `main`, so the run is repeated on the commit then waiting for approval.

The agent puts the run's link and those lines in a comment on PR 3. They go in the PR notes only after the production run, since a merge would move `main` under it. Antiphon is deployed nowhere yet, so only its own tests cover it.

**Before you approve the first production run that contains PR 4** (FU-990). The same `live-nightly` run, at least five minutes after `staging-live`, green on the commit you are approving, with the same lines. The agent puts its link and those lines in a comment on PR 4.

That run says nothing about production's registry. A Motif whose stored manifest there is from before 0.2.2 would be signed for in the old form, and would refuse every call from its deploy until a probe has seen its new manifest. That is checked: Cadence's production logs have a `motif_transition` line with `manifest_changed` for each of Tonic, Fugue and Repertoire at 2026-12-24 23:43:03 UTC, in the run that brought PR 3 to production (07d09d5c). Echo is never on production. If production is rolled back past that commit before PR 4's run, look for the lines again.

A run that stops halfway leaves calls working: the Motifs deploy first, and they take the form PR 3's Cadence already signs.

**Going back** is one step at a time, the last step first, each deployed before the next: PR 4, then PR 3, then PR 2. Reverting PR 4 alone is always safe. Reverting PR 3 while PR 4 is live leaves the Motifs refusing every call for the rest of that run or longer. Reverting PR 2 while PR 3 is live leaves the Motifs refusing Cadence's calls until a probe has seen their older manifests.

## Fugue's release (FUG-0011)

FUG-0011 PR 4 takes Fugue off `held.json` and binds it to Cadence (`MOTIF_FUGUE`) at every level, so its merge deploys Fugue to staging, and its production run to production. Fugue has no route (D-02): it is reached only through Cadence.

**Before you merge PR 4.** `POLYPHONY_FUGUE_CONFIG` is set for `staging` and `production` (`development/self-hosting.md`), and `development/scripts/deploy/private-config.sh --check <file>` finds the file sound. `development/scripts/numbers.sh index followups --open --release FUG-0011` lists nothing. No other production approval is waiting (approvals strand when newer commits pass staging), and `main` merges hold until this run finishes.

**Staging, after the merge.** The job applies Fugue's D1 migrations, deploys Fugue before Cadence, and writes the claims pair to Cadence, Tonic, Echo and Fugue (Fugue's verifier is new, so the whole pair is rewritten, D-332). Readers' Responses are open on staging (`FUGUE_RESPONSES` `open`). `staging-live` then runs `fugue.scope-advertised`; the nightly adds `fugue.tools-listed`, `fugue.owner-tools-hidden`, `fugue.latest` and `fugue.responses` (`development/live/fugue/`). Until you publish a staging Post, `fugue.responses` sends one Response to a slug no Post has and expects Fugue's not-found answer; once a Post exists, it sends a Response, lists it, withdraws it, reacts, and votes if the Post has a Poll. The Response is gone afterwards, but the check's own Reaction (and Vote) stays on that Post's counts: one each, the same every night, from the nightly's sign-in.

**Production.** Approve the run as usual. It applies Fugue's migrations, deploys Fugue before Cadence, and rewrites the claims pair to Cadence, Tonic and Fugue, so Tonic calls that land during the rewrite fail (as in "Production's claims pair"). Readers' Tools are closed (`FUGUE_RESPONSES` `closed`, D-389). The smoke check `production.metadata` now expects `fugue:read` and `fugue:respond` beside `tonic:read` in both metadata documents. If the run stops after Fugue but before Cadence, nothing reaches Fugue yet (the old Cadence has no binding to it) and Tonic may refuse until a re-run: approve a re-run of the same commit.

**Your reconnect.** Your MCP client's Owner Grant was made before Fugue's Scopes were live, and a Grant holds only the Scopes live when it was made (D-379). In Claude Code, add Fugue's Scopes to the pinned `oauth.scopes` on `stephen-gilboy`'s entry first, since signing in again asks only for that list (`development/runbooks/owner-sign-in.md`, "Reconnecting when a new Scope goes live"); then sign in with your TOTP code. The screen says that the app can publish on your blog and read your drafts, and the Grants page lists `fugue:write` and `fugue:read_private`. Until then Fugue's Owner Tools answer the unknown-Tool error for you too.

**Your own check, after the reconnect.** The production smoke check sends no credential, so it can't call Fugue's Tools; this is the part only you can do:

1. `fugue.latest` answers no items and no cursor (nothing published yet).
2. `fugue.respond` (any slug) answers `The tool failed.`: that is Responses closed. Cadence passes no Motif's own text (CAD-0002), so the closed wording "Responses aren't open on this blog yet." shows only in Fugue's log as `tools-call:motif:unavailable` (FU-821 gives each code its own fixed text).
3. Draft a Post with `fugue.draft_post`, publish it with `fugue.publish_post` (`replaces` 0 for the first; your app asks you first, and only a yes publishes, so it needs an app that shows forms, such as Claude Code), and `fugue.latest` lists it, for your Grant and for a Public one.

### Trying a draft's link on staging (FUG-0019)

Do this once, after the merge has reached staging and before you approve any production run. Production opens with the next run you approve, whichever merge that run is for. You need your staging sign-in with `fugue:write`, and a phone that can pass staging's Access.

1. Ask your agent to store a draft Post, for example "Test of the draft link", with a link in it. Its answer gives you an address on staging's host, `/draft/...`.
2. Open it on the phone. The page says first "Draft. Not published." and a four-digit code. Read to the end: all the words are there, and the link shows its real address.
3. Ask the agent to publish. The question names staging's host and the same code. Say no.
4. Ask it to change one word. The old page, loaded again, says that the draft changed and shows none of it. The new link shows another code.
5. Ask it to publish the new one, compare the code, and say yes. The link then shows nothing of the draft. Unpublish the Post when you are done.
6. Ask an agent to look at the `draft_page` line in staging's Workers Logs: no field of it may hold the address you opened. Cloudflare adds the address itself and writes `REDACTED` for the secret. Fugue draws only secrets that fit Cloudflare's rule for that (FU-1072). If one isn't masked, the rule has changed: file a follow-up.

If a code or a host differs, say no and tell an agent.

### Rolling Fugue back past FUG-0018

From FUG-0018 on, Fugue asks in the connected app before a Post or a Page is published or taken down, the home page moves, or a stored version is deleted (D-462). Code from before it doesn't ask. The Scope `fugue:write` stays with every connection that has it, so each of them could then publish with no question. Rolling back only FUG-0018's PR 3 takes the question away from Pages alone. The steps are the same for both.

**If it can't wait, Disable Fugue first** ([switch one Motif off](motif-switch.md)): that stops every call, and it lasts through deploys. Then do these in order, and switch Fugue on again after step 4. While it is off, `production.home-doors` and `production.draft-link` fail at the end of a production run, after the deploy itself is done; that is expected.

1. **Take the Scope out of the agents' set.** Release a revert of FER-0026's PR 2, and wait until its production run has finished. Otherwise an app that asks to connect again would get `fugue:write` back. Until FER-0026's PR 2 is on production, the set doesn't hold the Scope: skip this step.
2. **Wait ten minutes, then revoke every connection that holds `fugue:write`** on the Grants page (`/oauth/grants`), your own included. The wait is for sign-ins that were already under way.
3. **Roll Fugue back:** revert FUG-0018's pull requests on `main`, newest first, and approve the production run. FUG-0019's go before them, if they are released. PR 1 of FUG-0018 can stay: it only lets a form have no fields. Keep the runbooks as they are, or the revert takes these steps away: before you commit each revert, run `git checkout HEAD -- development/runbooks`.
4. **Look at the Grants page once more, twenty minutes after step 2,** and revoke what is new and holds `fugue:write`. A sign-in that was waiting for your approval lives ten minutes, and its code up to ten more, so a late one can end in a connection after step 2.

**Until Fugue asks again,** connect no app that asks for `fugue:write` by name. If you have to publish in that time, use a sign-in of your own that no agent works with, and revoke it when you are done.

**Don't drop the table `confirmations`.** Migration 0006 made it, and D1 remembers that it ran, so the revert leaves the table there and a later release goes on from it. Code from before PR 2 doesn't know the table, so Fugue's nightly copy fails with `undeclared table confirmations` until newer code runs again. Copies made before stay for their usual time. Keep such a rollback short. If it has to last, ask an agent to add `confirmations` to what the older code leaves out, in `edge/workers/motif-fugue/src/shell/backup.ts`. Rolling back PR 3 alone doesn't touch the copies.

**The table `draft_codes` is the same case** (FUG-0019 PR 1a, migration 0007). Don't drop it. Fugue's code from before PR 1a stops the nightly copy with `undeclared table draft_codes`, also when only FUG-0019 is rolled back; a rollback that lasts adds it in the same place. Drafts stay as they are. A draft that the older code stores has no code that counts, and gets one when newer code runs again.

**So is the table `draft_links`** (FUG-0019 PR 1b, migration 0008). Code from before PR 1b, PR 1a's included, stops the nightly copy with `undeclared table draft_links`, so rolling back PR 1b alone does it too. Don't drop the table; a rollback that lasts adds it in the same place. The older code makes no links, and those made before end by themselves within a day.

**So is Fermata's table `owner_sessions`** (FER-0013 PR 2a, migration 0015), also on production, where the migration runs although the switch `OWNER_PAGES` is off. Don't drop it. Fermata's code from before PR 2a stops Fermata's nightly copy with `undeclared table owner_sessions` until newer code runs again; a rollback that lasts adds the table to what that code leaves out, in `edge/workers/fermata/src/shell/backup.ts`. Older code reads no Owner session, and its sign-out ends none, so one begun before the rollback works again when newer code returns, but only within its 12 hours and its unused hour. To end them all, turn Lockdown on and then clear it.

**And Fermata's table `owner_confirmations`** (FER-0013 PR 3, migration 0016), also on production with the switch off. Don't drop it. Fermata's code from before PR 3, PRs 2a and 2b included, stops Fermata's nightly copy with `undeclared table owner_confirmations` until newer code runs again; a rollback that lasts adds the table to what that code leaves out, in the same place. Older code opens, confirms and uses none. One opened before the rollback ends by itself within ten minutes, and its row goes with its session, because the database does that and not the code.

**And Fermata's table `owner_held_requests`** (FER-0019 PR 1, migration 0017), also on production. Don't drop it. Fermata's code from before PR 1 stops Fermata's nightly copy with `undeclared table owner_held_requests` until newer code runs again; a rollback that lasts adds the table to what that code leaves out, in the same place. Older code makes and finishes none. One made before the rollback ends by itself within ten minutes; its row stays until newer code's retention run deletes it.

**And Fermata's tables `owner_notices` and `owner_notice_mail`** (FER-0027 PR 1, migration 0018), also on production. Don't drop them. Fermata's code from before PR 1 stops Fermata's nightly copy with `undeclared table` and their names until newer code runs again; a rollback that lasts adds both tables to what that code leaves out, in the same place. Older code stores and mails none. A notice stored before the rollback stays, and newer code's first hourly run mails it with the time it really happened.

**Roll Cadence back before Fermata past FER-0027.** From FER-0027 PR 2 on, Cadence calls no Tool that changes the public blog unless Fermata has stored an Owner notice (D-467). A Fermata from before PR 1 can't store one, so publishing, taking down and deleting then all stop with "Nothing was changed: a note for the Owner about this change couldn't be stored". Reading, drafts and `/mcp` go on. With Cadence rolled back past PR 2, those Tools work and nobody is mailed.

**Rolling back past FER-0019 PR 2 takes a protection away** (D-441). From PR 2 on, a new authenticator also takes a code mailed to the Owner. Fermata's code from before it makes one with a single Owner code again. So once `OWNER_PAGES` is `on` in production, set it to `off` **before** rolling back past PR 2, because codes are then typed on more pages than Fermata's own. Newer code refuses to confirm a setup that older code began: start it again.

**The same goes for rolling back past FER-0019 PR 3**, for backup codes. From PR 3 on, new backup codes also take the mailed code. Fermata's code from PR 2 and before makes them with a single Owner code again, so set `OWNER_PAGES` to `off` in production first. A request for backup codes that waits during the rollback can't be finished by the older code and ends by itself within ten minutes; nothing was made. "Send it again" and "Cancel" aren't there in older code either.

**Fermata's entrypoint `OwnerPages`** (FER-0013 PR 4) stores nothing of its own. Once Cadence binds it (CAD-0014), a Fermata from before PR 4 no longer has it, so every call fails and the Owner's own pages show their signed-out form; `/mcp` and signing in don't use it. Roll Cadence back first, or together with Fermata.

## The Owner check and the Subject pepper

The `staging` and `production` jobs hold the environment's Subject pepper (`POLYPHONY_SUBJECT_PEPPER`, made by the bootstrap, D-206) and refuse to run unless it, the stored `POLYPHONY_OWNER_EMAIL` and `POLYPHONY_OWNER_SUBJECT_ID` agree (`refusing to run: POLYPHONY_SUBJECT_PEPPER, POLYPHONY_OWNER_EMAIL and POLYPHONY_OWNER_SUBJECT_ID don't agree`). The check runs before any infrastructure is applied or Worker deployed, and names the variables, never their values. It also refuses a pepper that isn't 32 bytes of unpadded base64url and an email that isn't in its normalised form, rather than repairing either. If it refuses: someone changed the secret, the variable or the email. Don't edit the variable to match; find out which changed. Before Fermata has run, re-running the bootstrap after deleting both the pepper and the variable is safe (`bootstrap.md`, "A half-made environment"); after, it is a re-key (FU-368).

Which processes in those two deploy steps see the pepper:

| Process | Sees it |
| --- | --- |
| `staging.sh` / `production.sh` and `common.sh` (bash, repo code), and the system tools they start (`mkdir`, `mktemp`, `chmod`, `rm`) | yes (the step's `env:`) |
| `node config.mjs secret-names` and `check` (repo code; no npm module): masks it first, then runs the Owner check | yes |
| `node config.mjs exec <job> <root> -- …`: the parent | yes |
| … its child (`infra-plan.sh`, `infra-apply.sh`, `show-json.sh`, tofu and its provider, `cli.mjs digest`) | no: every job secret is removed, the private settings too (`--with-private` keeps those for `cli.mjs` alone, D-428) |
| `node cli.mjs may-promote` (production; GitHub's API in-process, no child) | yes |
| `node cli.mjs workers <env>`: the parent, which reads it for a `subject-pepper` row | yes |
| … the wrangler guard, `pnpm exec wrangler`, esbuild and everything they load | no (held back; a Worker gets it only through the 0600 bulk file, removed at once) |
| `node cli.mjs with-workers-dev <env> -- …`: the parent (staging and production) | yes |
| … the live hook and everything it starts | no: the hook keeps only its allowlist (hosts, CI's Access pair, the workers.dev subdomain and version ids, the step summary, `PATH`, `HOME`) |
| `node -p` reading `workers.json` in `staging.sh` (Node's own one-line evaluation; loads no module) | yes |
| checkout, setup-node and `setup.sh`, the job's other steps | no: the secret is set only on the deploy step |

Production's Owner TOTP secret and its claims seed (D-388) are held back from the same children, and so are both environments' backup signing root, GitHub's recovery key (D-397) and their Backblaze keys (D-399). Backup codes never pass through the deploy: Fermata makes them (D-355).

## The backup keys (OPS-0005, D-397)

The deploy derives each data Worker's `BACKUP_SIGNING_KEY` from the environment's `POLYPHONY_BACKUP_SIGNING_ROOT` and puts it in that Worker, as it does the claims pair. The staging and production jobs first check that `POLYPHONY_BACKUP_RECIPIENTS` and `POLYPHONY_BACKUP_VERIFYING_KEYS` read, name every component that signs, and belong to the root; `production-plan` checks all but the last before you are asked to approve. A refusal names the variable, and the way on is the bootstrap (`bootstrap.md`, "The recovery keys"). 

The staging and production jobs also hold `POLYPHONY_RECOVERY_KEY`, which opens a copy only when a component gets back its data or its keys; `production-plan` never has it. If it is missing, damaged or not the key the recipients name, the run's summary has a warning and the deploy goes on. Put it right then (`bootstrap.md`, "The recovery keys"): a deploy that has to restore something would stop.

The deploy also writes each data Worker's `BACKUP_SETTINGS` (the commit, the recovery keys' public halves and its stores' ids) and the `backup` Worker's `BACKUP_VERIFYING_KEYS`. Both are plain vars and hold nothing secret. The `backup` Worker goes to staging and production, after the data Workers it asks for copies. What it says when something is wrong, and the daily check of the copies in `drift.yml`, are in [restore.md](restore.md).

The staging and production jobs also hold `POLYPHONY_BACKUP_OUTSIDE_READ_KEY`, which reads the copies at Backblaze, for a store that was lost when Cloudflare has no copy to use ([restore.md](restore.md#when-only-backblaze-has-a-copy)). `production-plan` never has it. Without it, the run's summary has a warning and the deploy goes on. Production's dry run changes nothing, with one exception: after an approval that says so, it puts that copy into the backup bucket, and stops.

The `backup` Worker's one secret is `OUTSIDE_KEY`, from the environment's `POLYPHONY_BACKUP_OUTSIDE_KEY` (D-399). The staging and production jobs refuse to start without it, naming `outside-store.sh`, which makes it: [restore.md](restore.md#the-copy-at-backblaze).

## Building the Workers' WASM

Echo imports Counterpoint (`@polyphony/counterpoint`), whose WASM glue is git-ignored and built only by the gate. So the `staging`, `production-plan` and `production` jobs prepare their runner with `setup.sh --workers` (INFRA-0006): after the pinned tools and edge's locked install, it installs the pinned Rust toolchain (`rust-toolchain.toml`), fetches the locked crates and runs the gate's own step, `check.sh --only edge-wasm` (Counterpoint's, Fugue's, Repertoire's and the other packages' WASM, with the checksum-pinned `wasm-bindgen`). That step holds no secrets in any job, so no build script sees one. `production-plan` needs it because its dry run bundles production's Workers and judges the Library config's stand-in. The other jobs (`staging-live`, drift) bundle nothing and build no WASM. A failure here stops the job before any secret is read: read the build's output, fix it on `main`, and let the next push deploy.

## Expiring tokens

The four API tokens expire (the bootstrap sets the expiry). Before they do, run `bootstrap.sh --rotate <token name>`. The Access service tokens have their own expiry guard (`staging-access.md`). `GH_SETTINGS_READ_TOKEN` and the agent token are Stephen's: renew them in GitHub and re-run the bootstrap with the new value.

## Live checks

The live check suite (`development/live/`, OPS-0003) runs in three places, each naming its selection:

| Run | Selection | What it checks |
| --- | --- | --- |
| `staging` job, after the Workers | `component:reachability` | each staging Worker's workers.dev host and live preview URL don't answer |
| `staging-live` (every merge) and `live-nightly.yml` (every night) | `without-need:workers-dev` | Access refuses every route without credentials, a made-up pair or a forged assertion, and admits CI's pair; Cadence's request gates and its 401 Bearer challenge |
| `production` job, after the deploy | `without-need:access` | production's Workers' routes answer below 500 and their workers.dev hosts don't; no staging-only or held Worker answers on production |

Reading a failure: each scenario prints `live-check: ok|FAIL <id>: <title> - <detail>`, a failure also an `::error title=<id>::` annotation, and the run's summary has a table. The id's first word is the folder under `development/live/`; the detail gives status codes and fixed words only. A scenario that needs something the job doesn't hold fails naming it (`needs access`, `needs workers-dev`, `needs production-host`). `attack.audience` has its own steps below. The first `deploy.yml` run on `main` after OPS-0003 is the proof of the real shapes (Access's refusal by redirect or by 401/403).

A run that ends green with the warning "Live checks asked again" (FU-1073) met pages that were wrong right after the deploy and right a little later, most likely because Cloudflare still served the old version. The log's `asking again` lines say what was wrong. On production every check has then passed a second time, so most likely there is nothing to do; that pass can still have met the old version (FU-1074). If the same check does it on a release that didn't change its page, look for a real fault that comes and goes. On staging the warning also names the checks that ran only once, whose passes may be the old version's. If the release changed what one of them checks, start `live-nightly` by hand before you approve production. A check that "failed at the end" is a real failure: treat it as one.

**If `attack.audience` fails.** It asks production's Cadence to refuse a staging token, and only the nightly runs it.

- "production ACCEPTED the staging token: 200": a staging token may work on production. In this order:
  1. Check that the detail says 200, and that the variable is production's host: `gh variable get POLYPHONY_PRODUCTION_HOST --env staging-live`. With another host in it, correct the variable and run the nightly again.
  2. Turn Lockdown on for production ([Lockdown](lockdown.md)). It signs everyone out.
  3. Approve no production run until the cause is known.
  4. Compare the two environments' Fermata: the storage each one is bound to, and the audience each one gives its tokens and Cadence expects.
- "production: 429" or "503": usually a limit or an outage, but Cadence can also answer these after it has taken a token. Run the nightly again; if it repeats, find out from Cadence's logs which it was.
- "production: 302" or another 3xx: not Cadence's answer. The variable probably holds staging's host, where Access redirects.
- "production wasn't asked": no Sign-in mail arrived, usually because the hour's mails were spent. Run the nightly again an hour later.
- The detail starts "not reached", or names no answer from production: the staging part of the check failed, and production may or may not have been asked. Fix that and run the nightly again.
- Anything else about production: it didn't answer as Cadence does. Look at production first.

Re-running the nightly: run `live-nightly.yml` by hand (`workflow_dispatch`, no inputs) on `main`. A red nightly doesn't block promotion by itself, since promotion counts only `staging-live` in `deploy.yml` push runs on `main` (D-172); the next merge's `staging-live` meets the same drift or expired credential, so fix a red nightly before the next merge. `attack.audience` is the exception: no deploy runs it, so a fix for production doesn't wait for a green nightly. A nightly that overlapped a staging deploy may see a half-deployed state: re-run it. `production-plan` refuses while `live-nightly.yml` is disabled (GitHub disables a public repo's scheduled workflows after 60 days without activity); enable it again in the Actions tab.

Adding scenarios: a boundary story adds `development/live/<component>/index.mjs` (`development/live/README.md` is the contract). `staging-live`'s selection picks it up with no script change.
