---
story: INFRA-0009
plan_round: 1
---

# Plan for INFRA-0009: Token permission groups are checked by scope before, after and between bootstrap runs

## Intent
A Cloudflare token with the wrong permissions fails late, in a deploy, with an error that doesn't say why. After this story the mistake is named where it is made: before a token is written, right after, and once a week in between. The weekly look also catches a token someone changed by hand.

## State of the world
Read on `main` at d5cfd01.

- **Done by #71:** the bootstrap finds a permission group by name and scope, and `missingPermissionGroups` checks every API token's groups before the first write. Tests in `bootstrap.test.mjs` already pin both, the twin-named Access group included. Acceptance line 1 and the first task are met.
- **Done by OPS-0004:** `ensureTokenPermissions` compares an existing token's policies with its spec on every bootstrap run and corrects them.
- **Not done:**
  1. Nothing reads a token back after `createToken`, `ensureTokenPermissions` or `rollToken`.
  2. The six state tokens (`state-bootstrap.mjs`) take the first group with the right name, whatever its scope, and only after other writes. An existing one is never checked.
  3. `tokenPolicies` silently drops a permission whose scope is neither account nor zone.
  4. Lists are read as one page. `findToken` looks at the first 50 tokens only: past that, the bootstrap would miss a token and make a second one with the same name.
  5. Nothing looks between runs. Drift's token is read-only and can't read tokens.
- **Who notices today:** staging's deploy token fails within a day if it loses a permission, because staging deploys daily. Production's fails at a release, after the approval. **A token that gained a permission is never noticed.**
- **In flight on the same files:** OPS-0005 PR 5 (the Backblaze copy) and OPS-0007 (#513, plan). See "With the other two".
- **Drift from the story:** its Interface checks scopes only. Comparing the whole token with its spec covers wrong scope, missing, extra and wrong resource with one rule, so that replaces it. `followups.md` and `decisions.md` are now one file per entry.

## Research
| Source (URL) | Published / updated | Read on | What it changed in this plan |
| --- | --- | --- | --- |
| https://developers.cloudflare.com/api/resources/user/subresources/tokens/subresources/permission_groups/methods/list/ | current docs | 2026-12-23 | Groups carry `scopes` (account, zone, user, R2 bucket) and `is_selectable`. The answer carries `result_info`, but no page parameter is documented: read on until `total_count` is reached, and fail if it can't be |
| https://developers.cloudflare.com/api/resources/user/subresources/tokens/methods/get/ | current docs | 2026-12-23 | Reading a token needs API Tokens Read or Write. The answer has policies, status and expiry, **never the value**, only its first and last characters. Those must not be logged either |
| https://developers.cloudflare.com/fundamentals/api/reference/permissions/ | 2026-12-18 | 2026-12-23 | API Tokens Read is a user permission: it covers all of the user's tokens, not one account's |
| https://developers.cloudflare.com/fundamentals/api/how-to/create-via-api/ | 2026-09-28 | 2026-12-23 | Groups are matched by id because names can change. A user permission's resource is that one user |
| https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/ | 2026-12-18 | 2026-12-23 | Account-owned tokens could be read with an account permission, but don't support Turnstile, which the deploy tokens need. Not an option today |

No dependency is added. One page carried a note asking agents to use its search API; it was read as data.

## Approach

### 1. One matcher, one comparison (PR 1)
A new pure module, `development/scripts/infra/lib/token-policies.mjs`. It takes over `groupsAt`, `tokenPolicies`, `samePolicies` and `missingPermissionGroups` from `bootstrap.mjs`, so both bootstraps use the same code (`bootstrap.mjs` already imports from there).

- Four scopes: account, zone, R2 bucket and user. **Any other scope is refused.** Groups Cloudflare marks as not selectable don't count as offered.
- `tokenFindings(token, spec, groups, ids)`: from a token as Cloudflare reports it to a sorted list of findings. Each names the token and the permission: missing, not in its spec, at the wrong scope, or on a resource the spec doesn't name. A policy with an effect other than allow and a token that isn't active are findings too. A group id Cloudflare no longer lists is reported as "an unknown permission".
- `stateTokenSpecs()`: the six state tokens in the same form as the four API tokens. The pre-check covers all ten, before the first write.

**Read back after every write.** `createToken`, `ensureTokenPermissions` and `rollToken` read the token again and run `tokenFindings`. A finding stops the run **before the value goes to GitHub**. Running it again is safe: the token now exists without its secret, which is the case the bootstrap already repairs. A read that comes back stale is tried again for a few seconds before it counts.

**Every page.** One helper reads a whole list, for groups and for tokens. Two tokens with one of our names is an error that names it; the bootstrap doesn't guess which is real.

### 2. The weekly look (PR 2)
`development/scripts/deploy/lib/token-check.mjs`, called by `drift.sh` after the three plans. It lists the tokens, takes only names starting with `polyphony-`, reads each, and reports:
- every finding of `tokenFindings` for a token with a spec;
- a spec with no token, or with two;
- a `polyphony-` token with no spec, such as a one-off mail token whose delete failed.

It fails closed: a refused request, an unreadable answer or a missing credential is red. The log is public, so it prints our own token names and Cloudflare's permission names, both public in this repo already. A name that isn't one of ours in form is counted, not printed. It never prints an id, a resource, a value's first or last characters, or anything about a token outside the prefix. When all is well it prints one line.

**The credential, which is Stephen's choice.** None of the tokens CI holds can read tokens. Recommended: an eleventh token, `polyphony-token-reader`, with **API Tokens Read and nothing else**, for 90 days, made by the bootstrap and stored only in the `drift` environment.
- *What it could tell a thief:* the names, permissions and last use of all his Cloudflare tokens, those for other accounts included. No values, and it can change nothing.
- *Why that is acceptable:* `drift` runs only on `main`, and already holds the passphrases that open all three states, which are worth far more.
- *What it buys:* a widened or broken production token is known within a week, not at the next release or never.

Its own spec is checked like the others.

*Alternatives considered:*
- *No new token; the check runs only when he runs the bootstrap* (`bootstrap.sh --check-tokens`). Nothing new to steal or renew, but nobody looks between runs, which acceptance line 3 asks for.
- *Give drift's existing token the permission.* One token fewer, but a widened one, and it is used by OpenTofu and its providers. The story warns against it.
- *Try each token against the API.* A write permission can't be tested without writing, and an extra one never shows.
- *Account-owned tokens.* See Research.

If Stephen prefers no new token, PR 2 becomes that command, and acceptance line 3 changes to match. PR 1 is the same either way.

### With the other two
| Matter | Who |
| --- | --- |
| Order on `bootstrap.mjs`, `settings.json` and `config.mjs` | One PR open on these files at a time: OPS-0005 PR 5, then PR 1 here, then OPS-0007's PRs, then PR 2 here. PR 1 here doesn't touch `settings.json`. **OPS-0007 PR 2 has a date (end of February). If this story is late, it goes first** and PR 1 rebases |
| Backblaze's keys | Not Cloudflare tokens, so outside this story. Their permissions are OPS-0005 PR 5's to check |
| "Each token has the permissions of its spec", in OPS-0007's `--rotate tokens` pre-flight | It calls `tokenFindings`. Whichever PR lands second joins them |
| The reader's own expiry | One more row in OPS-0007's inventory and in `--rotate tokens`, which then rolls eleven |
| Expiry dates | OPS-0007 works them out from when GitHub last wrote each secret. The reader could read Cloudflare's real dates. Offered to that story, not assumed here |

### The chain
| PR | What | Code / tests (lines) |
| --- | --- | --- |
| 1 | The shared module, state tokens in the pre-check, read-back, whole lists | 150 / 230 (about 60 moved) |
| 2 | The reader token, the weekly look, runbooks | 120 / 200 |

Both are Owner paths, so each is Stephen's merge. **His one step by hand:** before PR 2 merges, he runs the bootstrap from its branch, as for any token change. The bootstrap's pre-check already looks for the new permission before it writes. Between his run and the merge, drift is red for a secret name `main` doesn't know yet.

## Contexts and paths
Platform only. Glossary: none.

`development/scripts/infra/lib/{token-policies,state-bootstrap}.mjs`, `development/scripts/tests/infra/**`, `development/scripts/bootstrap/lib/bootstrap.mjs`, `development/scripts/tests/bootstrap/**`, `development/scripts/deploy/drift.sh`, `development/scripts/deploy/lib/token-check.mjs`, `development/scripts/tests/deploy/**`, `development/scripts/repo-settings/settings.json` and its tests, `.github/workflows/drift.yml`, `development/runbooks/{bootstrap,deploy}.md`, `development/threat-model.md`, the new decision's file.

## Changes to the story
| What | Before | After | Reason |
| --- | --- | --- | --- |
| paths | | the list above | The shared module, `settings.json`, one file per decision |
| acceptance 1 | names only the bootstrap's specs | adds "for the four API tokens, the six state tokens and the reader" | State tokens were outside it |
| acceptance 2 | "every permission group's scopes include its policy's scope" | "its permissions, scopes and resources are exactly its spec's", and "before its value is stored" | One rule covers more; a bad token never reaches CI |
| acceptance 3 | "a deploy token whose permission group has drifted to the wrong scope" | "any of the bootstrap's tokens that differs from its spec" | Same check |
| acceptance, new | | "Given more tokens than one page holds, when the bootstrap looks for one, then it finds it, and two with the same name stop the run" | State of the world, 4 |
| security, new | | "Given the weekly check's credential, then it can read tokens and change nothing, and it is in the `drift` environment only" | The new token |
| security, new | | "Given any outcome of the check, then the public log holds no id, no resource, no part of a value and nothing about a token outside `polyphony-`" | The reader sees all his tokens |
| Interface | `assertTokenScopes(token, groups)` | `tokenFindings(token, spec, groups, ids)` | Drift |
| tasks | pin #71's check; record the Dec 11 repair | the first is done; the runbook gets one line on the repair and how to read a finding | Already pinned |

## Decision impacts
One new PROPOSED entry, written after APPROVE, so **the PR waits for Stephen**: *a read-only token that can read tokens checks CI's tokens weekly*. It amends D-47's list of CI credentials. CI still can't make or change a token.

## Threat model wording
For the build's PR 2 to add to B9 (operator and CI to Cloudflare):

> A token changed by hand, or made with a group at the wrong scope: the bootstrap reads back each token it writes, and drift compares all of them with their specs once a week. The credential for that reads every token the Owner has, never a value, and can change none; it is in `drift` alone.

Accepted risk to propose with it: *someone with code running in the `drift` job could list the names and permissions of all the Owner's Cloudflare tokens, those for his other accounts included.*

## Attacker scenarios
- **A widened token:** a write permission added to each read-only token; a second zone or bucket added to a policy; a zone-scoped group in an account policy, and the reverse. Each is a named finding.
- **A look-alike:** a second `polyphony-deploy-production`; a `polyphony-` token with no spec; a token name holding terminal codes or a workflow command, which is counted and not printed.
- **Leakage:** planted values, ids, prefixes and suffixes, and a token for another account, are looked for in every output, on success and on each failure.
- **Silence:** the reader missing, expired, refused, or answered with an empty or shortened list is red, never green.
- **Lying lists:** a `total_count` that is never reached ends with an error, not an endless loop.

## Test plan
Security lines first, with the bootstrap's existing fakes. PR 1: a table of near-miss tokens for `tokenFindings`; a property test that a token made from a spec has no findings and any single change gives at least one; a stop at each read-back, with nothing stored and a clean second run. The moved functions keep their tests unchanged. PR 2: `drift.sh` with a fake API for each outcome. After the merge, one drift run started by hand and green.

## Risks and questions
- **How Cloudflare reports an R2 token's policy** hasn't been seen; only what the bootstrap sends has. If it reads back in another form, the check would be red for a good token. PR 2's first run, before it merges, shows it, and the comparison is fixed there.
- **Whether API Tokens Read may be given to a token made through the API** isn't stated. The pre-check finds out before any write. If not, PR 2 falls back to the command.
- **More red drift runs.** Drift is red today for other reasons, and a check inside a red run is easy to miss. The findings go in the run's summary, and drift needs to be green for this to be worth much.
- **For Stephen:** the reader token, yes or no (yes recommended), given by merging this plan; then one bootstrap run before PR 2.

## Plan review
<!-- The Plan reviewer writes here: round, verdict (APPROVE / CHANGES / ESCALATE), numbered findings, date. Keep earlier rounds. -->

### Round 1: CHANGES (top tier, 2026-12-23)

The direction is right, and PR 1 is worth having whatever the Owner decides about the token. The survey matches `main` except where a finding says otherwise. Cloudflare's docs support the recommended credential: API Tokens Read exists as a user permission; reading, listing and the permission groups accept it; making a token and rolling one ask for API Tokens Write; no read answers with a token's value.

1. **A stop at a read-back can break a working token, and running again doesn't repair it** (Approach 1, "Running it again is safe").
   - *After a roll:* the old value is already dead and the new one is thrown away, while GitHub still lists the secret. `runBootstrap` skips a token whose secret is there (`bootstrap.mjs`, the loop over `tokenSpecs()`), so the next plain run says all is well and the deploys fail. `state-rotation.mjs` rolls staging's read-only state token through the same `rollToken`.
   - *After making a state token:* the next run stops at "exists but its credentials weren't given; pass them, or revoke the token" (`state-bootstrap.mjs`), which means a deletion by hand.
   - *An existing state token with wrong permissions* would be red every week, and no command corrects it.

   *Passes when:* everything that can be compared is compared before the roll, a finding after a roll still leaves GitHub with a working value or a plain re-run that repairs it, a state token made and then refused is deleted or replaced by the next run, and the plan names the command that corrects a state token. Each has a test that stops there and runs again.
2. **Nothing says where the reader's user id comes from.** Its policy needs `com.cloudflare.api.user.<id>`. Cloudflare's `GET /user` asks for User Details Read, which the bootstrap's token doesn't have (runbook: API Tokens Edit only), and neither would the reader. The bootstrap has only an account id and a zone id.
   *Passes when:* the plan names the source for the bootstrap and for the weekly look, and it is in the read-only pre-check. One to try: verify the token in use, read it by its id, and take the user from its own policy.
3. **The new credential would sit beside OpenTofu and its providers.** `drift.sh` runs in one step whose environment holds every secret. `rootEnv` strips only the names listed for the job in `development/scripts/deploy/lib/config.mjs`, and that file isn't in the plan's paths. Left out, the reader reaches every provider, which is the plan's own reason for not widening drift's token. Listed as required, a missing reader stops all three plans too.
   *Passes when:* the look is its own job in the `drift` environment, given only the reader and the ids it compares with, with no OpenTofu in it; the paths list each file that needs; and a test shows no other job or child process gets the reader.
4. **A red result here would not be noticed.** `drift.yml` has five runs so far and all five failed. On Dec 21 both of its jobs were red, for reasons unrelated to tokens. A finding in the summary of a run that is always red is close to silent, and the plan only says drift "needs to be green". OPS-0007's plan gave its expiry check a workflow of its own for this reason.
   *Passes when:* a token finding turns red something that is otherwise green: a workflow of its own, or a place in OPS-0007's `expiry.yml`, or PR 2 waits for a green drift run on `main`. If it leaves `drift.yml`, `production-plan` must also refuse when the new workflow is switched off, as it does for `drift.yml`.
5. **The comparison misses the expiry and the conditions.** `tokenFindings` looks at policies, effect and status. A token edited to never expire passes, though D-47 asks for an expiry. So does one with an address filter or a start date the bootstrap never sets. Cloudflare returns all three.
   *Passes when:* no expiry, an expiry further off than the spec's life, a condition and a start date in the future are findings, each with a near-miss test. They name the field, never its value.
6. **What a thief learns is understated, and the Owner decides on it.** Besides names, permissions and last use, the answers hold the account, zone and bucket ids each token reaches, any address filter, each token's id (for an R2 token, the S3 access key id) and the last four characters of its value.
   *Passes when:* the credential section, the accepted risk and the new decision say so. The recommendation can stand: `drift` already holds more in the state passphrases, and the reader can change nothing. Say plainly that what is new is the reach beyond this project's account.
7. **The public log can print a name that isn't public.** The plan says the names it prints are in the repo already. A `polyphony-` token with no spec isn't, and the prefix is only a habit.
   *Passes when:* the log prints only names the code knows (the specs, the one-off mail tokens, the retired ones). Any other `polyphony-` token is red and counted, and the Owner sees its name with a command on his own machine. The new security line says the same.
8. **PR 2 can't be tried before it merges the way the plan says.** Risks relies on "PR 2's first run, before it merges" to show how an R2 policy reads back. The `drift` environment allows only `main`, and so does the workflow. The bootstrap run from the branch wouldn't show it either: it doesn't touch state tokens while their secrets exist.
   *Passes when:* a read-only `bootstrap.sh --check-tokens` exists in both variants, not only as the fallback, and the Owner's one run from PR 2's branch ends with it over all eleven tokens. It also gives him finding 7's names.
9. **The order with OPS-0007 is open-ended, and one file is missing.** "Then OPS-0007's PRs, then PR 2 here" includes its PR 4, which waits for OPS-0005 PR 9, and its PR 5; neither has a date. Its PR 1 also adds a gate that refuses a secret in `settings.json` with no row in `development/scripts/deploy/inventory.json`, which isn't in the paths here.
   *Passes when:* PR 2 comes after OPS-0007's PRs 1 to 3 by number, and the paths and PR 2's row include the inventory. OPS-0005 PR 5 first, and OPS-0007 PR 2 going ahead if this is late, are both right.

**Non-blocking**
- The bootstrap's `call()` puts the path in its error, token id included (`Cloudflare API GET /user/tokens/<id> answered 403`). If the weekly look shares that adapter, the id reaches the public log. The leakage scenario should use exactly this failure.
- Cloudflare's schema lets a policy's `resources` be a nested map (all zones in an account). Test that form as a widened token, and `account.*` and `zone.*` too.
- A pull request that changes a token's spec is bootstrapped before it merges, so a weekly look in between is red. One line in the runbook saves a false alarm.
- Say in the finding's text which command fixes it, as OPS-0007's check does.

**For the Owner:** the reader token stays his choice, made by merging the plan. With findings 3, 4 and 6 settled I would also recommend yes. Without finding 4 it is a credential to hold and renew for a warning nobody sees.

#### Not checked
- Whether Cloudflare lets the "Create Additional Tokens" token grant API Tokens Read. The docs don't say; the pre-check would, before any write.
- That Cloudflare refuses a write from an API Tokens Read token. Taken from the permissions its docs list, not tried.
- How a real R2 token's policy, and a user policy, read back.
- That finding 2's suggested source works: the docs show the calls, but I didn't run them.
- OPS-0005 PR 5's code, which isn't pushed; its order is taken from the two plans.
- Nothing was run: no test, gate or script. TON-0006, in the same pull request, has its own reviewer.
