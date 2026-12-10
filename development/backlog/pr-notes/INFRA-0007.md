# PR notes: INFRA-0007 Staging's mail capture store (PR 1 of 5: guards)

## What was built
PR 1 of the five-PR chain under the approved plan: the guards that keep the capture Worker on staging only, before it holds anything.
- **Route table** (`edge/packages/testkit/src/environments.ts`): a row may name the deployed `environments` it applies to (default both). New component `mail-capture`, one row, `/_mail-capture` prefix, staging only, so production's routes and route template for it are empty. `NEVER_PRODUCTION = ["mail-capture"]` beside the table.
- **Environments check** (`rules.mjs`): new rule `never-production`: a `NEVER_PRODUCTION` component's `env.production` holds no routes and no placeholder. New placeholder `{{access-ci-client-id}}`, staging only, filled from `POLYPHONY_ACCESS_CI_CLIENT_ID` and checked as `<id>.access` (`ACCESS_CLIENT_ID_RE`).
- **Guard** (`guard.mjs`): `accessFactsFrom` also reads `POLYPHONY_ACCESS_CI_CLIENT_ID`: optional, never without the team domain and audience, refused by name (never value) when malformed.
- **Deploy**: `access-facts.mjs` also keeps CI's client id from the `access_tokens` output and refuses a staging state without a well-formed one; `cli.mjs` masks it and passes it to the guard; `workers.mjs` `componentsFor` refuses production when a `NEVER_PRODUCTION` Worker is on neither deploy list.
- **Skeleton Worker** `edge/workers/mail-capture` (`polyphony-mail-capture-{local,staging,production}`): staging route from the table, staging vars `{{access-team-domain}}`, `{{access-aud}}`, `{{access-ci-client-id}}`; production has no routes and no placeholders. Its `fetch` answers a fixed 404 (`no-store`, `nosniff`) and keeps nothing. Listed in `held.json` only (not `staging-only.json`: `componentsFor` refuses a Worker on both), so no environment deploys it until PR 4.
- **D-280** PROPOSED; environments README rows (`{{access-ci-client-id}}`, `never-production`, environment-limited rows); story updated from the approved plan.

## Why
The capture store is a new trust boundary that must never exist on production. Putting the route, rule, deploy refusal and CI's client id in place first means every later slice lands behind guards that already hold, and the Worker stays held until its Email Routing rule exists.

## How it's tested
- `edge/packages/testkit/test/environments.test.ts`: the table's rows now include `mail-capture`; its staging route and template, and empty production and local routes; `NEVER_PRODUCTION`; staging-equals-production checked for rows with no environment limit.
- `development/scripts/tests/environments/environments.test.sh` (+2 security scenarios): the committed mail-capture config passes; a production route or a production placeholder fails `never-production`; the guard fills `{{access-ci-client-id}}` from the fact, and refuses it missing, malformed (no value printed), or asked for in production; CI's client id alone (without team domain and audience) is refused.
- `development/scripts/tests/deploy/unit/workers.test.mjs` (+2): production refuses a never-production Worker on neither list; staging-only or held, it is skipped; in the repo it is held in both environments.
- `development/scripts/tests/deploy/deploy.test.sh`: staging's state fixture carries CI's client id; a staging state with a malformed CI client id stops before any Worker deploys, naming the output and never the value; the client id is masked and printed nowhere else.
- `edge/workers/mail-capture/test/skeleton.test.ts` (local, staging, production projects): every request gets the fixed 404 with `no-store` and `nosniff`.
- Full gate run locally before pushing.

## Deviations from the approved plan
- `development/scripts/deploy/lib/cli.mjs` and `edge/packages/testkit/test/environments.test.ts` added to the story's paths (passing and masking CI's client id; the route table's own tests).
- `accessFactsFrom` treats CI's client id as optional (the team domain and audience stay both-or-neither), so Cadence's existing staging deploy is unchanged; the deploy itself requires it from staging's state.

- `staging-only.json` doesn't list `mail-capture` (the plan's step 1 said it would): `componentsFor` refuses a Worker on both `held.json` and `staging-only.json`, so PR 1 holds it only. PR 4 must add it to `staging-only.json` in the same change that takes it off `held.json`, or the production deploy refuses (plan review note 1; code review r1 note 1).
- Every staging deploy now needs CI's client id in staging's `access_tokens` output; a state without a well-formed one stops the deploy (fails closed).
- The plan's "PR 1: acceptance 5, security 6" uses the story's old numbering; in the updated story they are acceptance 6 and security 7.

## New dependencies
None (the skeleton uses the workspace's existing pins; `edge/pnpm-lock.yaml` gains the new workspace member only).

## Blockers
Touches `requirements/` (D-280): needs Stephen's merge. Should merge after OVT-0001 (#86), which shares `environments.ts`, `rules.mjs`, the README and the lockfile.

## Follow-ups
FU-532 (the deploy guard itself refuses `guard.mjs deploy --env production` for a `NEVER_PRODUCTION` Worker; code review r1 note 2). FU-530 and FU-531 are filed with PR 4.

## Surprises
- None beyond the deviations above.

## What slowed me down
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
