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

## New dependencies
None (the skeleton uses the workspace's existing pins; `edge/pnpm-lock.yaml` gains the new workspace member only).

## Blockers
Touches `requirements/` (D-280): needs Stephen's merge. Should merge after OVT-0001 (#86), which shares `environments.ts`, `rules.mjs`, the README and the lockfile.

## Follow-ups
None new in this PR (FU-530 and FU-531 are filed with PR 4).

## Surprises
- `componentsFor` refuses a Worker on both `held.json` and `staging-only.json`, so the held skeleton can't also be listed staging-only until PR 4 takes it off the held list.

## What slowed me down
Reading three existing guard layers (route table, environments rules, deploy lists) to find where "never production" belongs in each.
