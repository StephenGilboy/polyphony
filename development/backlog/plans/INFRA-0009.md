---
story: INFRA-0009
plan_round: 3
prs: [PR1, PR2]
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
  6. `ensureTokenPermissions` looks at policies only. A token edited to have an address filter, a start date, another expiry or a disabled status is neither noticed nor corrected, and `rollToken` keeps the first two and the status.
  7. `rollToken` ends the old value before anything is compared. If a run stops between that and the write to GitHub, GitHub keeps a dead value, and a plain run says "kept".
- **What a state token's repair does today: nothing.** The state step runs only while a state secret is missing, and stops at "exists but its credentials weren't given" as soon as it meets a token that exists. Each state token is stored as a key id and a secret, most read-only ones in two environments.
- **Drift is red.** `drift.yml` has run five times and failed five times, for reasons that have nothing to do with tokens. Another thread is getting it green.
- **Who notices today:** staging's deploy token fails within a day if it loses a permission, because staging deploys daily. Production's fails at a release, after the approval. **A token that gained a permission is never noticed.**
- **In flight on the same files:** OPS-0005 PR 5 (the Backblaze copy) and OPS-0007 (#513, plan). See "With the other two".
- **Drift from the story:** its Interface checks scopes only. Comparing the whole token with its spec covers wrong scope, missing, extra and wrong resource with one rule, so that replaces it. `followups.md` and `decisions.md` are now one file per entry.

## Research
| Source (URL) | Published / updated | Read on | What it changed in this plan |
| --- | --- | --- | --- |
| https://developers.cloudflare.com/api/resources/user/subresources/tokens/subresources/permission_groups/methods/list/ | current docs | 2026-12-23 | Groups carry `scopes` (account, zone, user, R2 bucket) and `is_selectable`. The answer carries `result_info`, but no page parameter is documented: read on until `total_count` is reached, and fail if it can't be |
| https://developers.cloudflare.com/api/resources/user/subresources/tokens/methods/get/ | current docs | 2026-12-23 | Reading a token needs API Tokens Read or Write. The answer has policies, status and expiry, **never the value**, only its first and last characters. Also its id, address filter and start date. None of these may be logged |
| https://developers.cloudflare.com/api/resources/user/subresources/tokens/methods/list/ | current docs | 2026-12-23 | Expired tokens are left out unless `include_expired` is set, and then only the recent ones are listed. Whether one can be renewed isn't said, so it never is: a new one is made (from round 3 of the review) |
| https://developers.cloudflare.com/fundamentals/api/reference/permissions/ | 2026-12-18 | 2026-12-23 | API Tokens Read is a user permission: it covers all of the user's tokens, not one account's |
| https://developers.cloudflare.com/fundamentals/api/how-to/create-via-api/ | 2026-09-28 | 2026-12-23 | Groups are matched by id because names can change. A user permission's resource is that one user |
| https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/ | 2026-12-18 | 2026-12-23 | Account-owned tokens could be read with an account permission, but don't support Turnstile, which the deploy tokens need. Not an option today |

No dependency is added. One page carried a note asking agents to use its search API; it was read as data.

## Approach

### 1. One matcher, one comparison (PR 1)
A new pure module, `development/scripts/infra/lib/token-policies.mjs`. It takes over `groupsAt`, `tokenPolicies`, `samePolicies` and `missingPermissionGroups` from `bootstrap.mjs`, so both bootstraps use the same code (`bootstrap.mjs` already imports from there).

- Four scopes: account, zone, R2 bucket and user. **Any other scope is refused.** Groups Cloudflare marks as not selectable don't count as offered.
- `tokenFindings(token, spec, groups, ids, now)`: from a token as Cloudflare reports it to a sorted list of findings. Each names the token and the permission: missing, not in its spec, at the wrong scope, or on a resource the spec doesn't name. A policy with an effect other than allow and a token that isn't active are findings too. **So are:** no expiry, an expiry more than a day further off than the spec's life (a dashboard's 90 days may end a little later than ours), a condition such as an address filter, and a start date still to come. These name the field, never its value. A resource map with a nested or wildcard form (`all zones`) is a finding, since no spec has one. Each finding ends with the command that clears it (below). A group id Cloudflare no longer lists is reported as "an unknown permission".
- `stateTokenSpecs()`: the six state tokens in the same form as the four API tokens. The check that every permission group exists covers all ten, before the first write.

**Compare around every write, so that a stop never leaves CI with a dead token.**

| Write | Order | If the comparison finds something, or the run stops |
| --- | --- | --- |
| Correct a token (`ensureToken`, below) | write everything the spec fixes, read back, compare | The value never changed, so CI goes on as before. A plain re-run tries again |
| Make an API token | make, read back, compare, **then** store in GitHub | The new token is deleted; nobody has its value. If the delete fails too, a re-run finds a token whose secret is missing and rolls it, as today |
| Roll an API token (`rollToken`) | correct it, set a fresh expiry, read back, compare, **then** delete the GitHub secret, roll and store the new value, with no check in between; compare once more at the end | Before the delete: the old value still works. Between the delete and the store: the secret is missing, which a plain re-run already repairs by rolling again. After it: GitHub has the new, working value |

Deleting the secret first is what makes a stop visible: a dead value looks the same to GitHub as a good one, and a missing one doesn't. It is deleted only when it is listed. **This is for API tokens and the reader, which have one copy each.** The delete sits in the bootstrap's API token loop, not in `rollToken`. A state token has several copies, and its two commands (`--rotate staging-state` today, OPS-0007's `--rotate tokens`) write every copy and are simply run again after a stop.

`--rotate staging-state` compares in its `preflight`, so a finding is listed with the other gaps under "nothing was changed". A token that has expired or is gone stops it there, with the steps by hand; today's advice to "run the bootstrap without `--rotate` first" goes, because a plain run would stop too.

**Correcting a token** (`ensureToken`, in place of `ensureTokenPermissions`) writes everything the spec fixes and keeps the value: name, policies, active status, no address filter, no start date. An expiry that is missing or too far off becomes the spec's life from now; any other is kept. Every plain bootstrap run does this for the four API tokens, the six state tokens and, from PR 2, the reader, whether or not a secret is missing. Cloudflare's docs don't say what its update does with a field that is left out, so the read-back decides: a finding that is still there stops the run, before any roll.

**What clears each finding:**

| Finding | API token, reader | State token |
| --- | --- | --- |
| Permission missing, extra or at the wrong scope; wrong or nested resource; effect other than allow; disabled; address filter; start date; no expiry or one too far off | `bootstrap.sh` | `bootstrap.sh` |
| The same, still there after `bootstrap.sh` (Cloudflare kept a field) | delete the token in the dashboard, then the next row | the steps by hand |
| The spec has no token | `bootstrap.sh --rotate <name>`, which makes it and replaces the secret | the steps by hand |
| Expired | `bootstrap.sh --rotate <name>`, which deletes it, makes a new one and replaces the secret. It is never renewed | the steps by hand, until OPS-0007 PR 1 brings `--rotate tokens` |
| A copy missing in GitHub (the bootstrap only; the weekly look can't list secrets) | `bootstrap.sh`, which rolls it | as for an expired one |
| Two tokens with the name, or an unknown permission | the runbook: which to delete | the same |

**Looking tokens up.** The lookup asks for expired tokens too. An active token wins over an expired one of the same name, so a leftover isn't "two tokens with the name".

**Missing means: no such token, while GitHub still lists its secret.** No token and no secret is a first install, or the run that adds the reader, and the token is made. An environment that doesn't exist yet holds no secrets (as `pepperState` already reads it).

A missing or expired token is found in the read-only pre-check. A plain run stops there with nothing changed and names every one: the state tokens first, with their steps by hand, then one `--rotate` command for all the API tokens. An **API token** named in `--rotate` is let through. The name of a state token there is refused with the steps by hand, until OPS-0007 PR 1 makes it work; today it does nothing and says nothing.

**The state step never repairs, and never deletes what might be in use.** The pre-check sorts each root by what exists, before the first write:

| The root has | What the run does |
| --- | --- |
| both tokens, and every copy of both and of the passphrase | corrects the tokens in place. No value or passphrase is touched |
| neither token, and no copy of either or of the passphrase | makes them, as today (a new install) |
| anything else: one copy missing, one token missing, a passphrase missing | **stops, with nothing changed.** It names the missing copies and the steps by hand |

- So the skip in `put` can't mix an old copy with a new one: a state token is made only where no copy exists.
- On a new install the state step returns its values only when all roots are made, compared and fenced. If it stops first, because a comparison fails or the bucket already holds a state whose passphrase isn't known, it deletes the tokens **this run** made. Nobody has their values. If a delete fails too, or the run is killed, the next run lands in the third row.
- When only some roots are new, the state step runs for those alone. The fence check tries their credentials on every root's bucket; a complete root's credentials can't be read back, so they aren't tried. Staging's credential is shown only when this run made it.
- The storage address, which isn't part of a credential, is stored on its own. Today a missing copy of it alone starts the state step.

**The steps by hand** are one new section in the bootstrap runbook, for one state token:
1. On Cloudflare's R2 page, make a new **User** API token with the name, the one bucket and the permission the finding gives, for 90 days. Not an Account token: those aren't in the list the check reads, so it would still be called missing. That page shows the key id and the secret; a roll on the profile page gives only the token's value.
2. Write both to every place the finding lists, typed hidden into `gh secret set`.
3. For staging's read-only token, put them in the password store too, in place of the old ones.
4. Delete the old token, if there is one.
5. Run `--check-tokens`. It allows an expiry up to a day past ours.

For a new install that stopped halfway and has no state yet it is shorter: delete the root's tokens and secrets, and run again. A missing passphrase is never made afresh for a root with state; the runbook's lost-passphrase page has that case.

*Why no automatic repair of state tokens here:* it needs every copy overwritten, a wait for running jobs and the fence proven again. That is what OPS-0007 PR 1 builds for all ten: its `--rotate tokens` clears a lost copy, an expired token and one that is gone. So nothing is left over for a follow-up.

A read that comes back stale is tried again for a few seconds before it counts.

**`bootstrap.sh --check-tokens`**, alone and read-only: the same comparison over every token with a spec, on his machine, with the short-lived token the bootstrap already asks for. It changes nothing, and it runs before `runBootstrap`, whose first steps write. It also lists missing copies, and names every other `polyphony-` token, which the public log never does; control characters are stripped.

**The errors.** The Cloudflare adapter puts the path in its errors, token id included. It now replaces every id in a path, as it already does for the account and the zone.

**Every page.** One helper reads a whole list, for groups and for tokens. Two tokens with one of our names is an error that names it; the bootstrap doesn't guess which is real.

### 2. The weekly look (PR 2)
**A job of its own in `drift.yml`, `tokens`**, which runs `development/scripts/deploy/token-check.sh`. It has the reader, the account id and the zone id, and nothing else: no OpenTofu, no provider, no state credential. The `infra` and `settings` jobs never get the reader. `config.mjs` lists the job's names separately, so a missing reader turns this job red and leaves the three plans alone.

It lists the tokens, takes only names starting with `polyphony-`, reads each that has a spec, and reports:
- every finding of `tokenFindings`;
- a spec with no token, or with two;
- how many `polyphony-` tokens have no spec, such as one made by hand.

**What the public log may hold.** Names the code already knows: the specs, the one-off mail tokens and the retired ones. Any other `polyphony-` token is red and only **counted**; `bootstrap.sh --check-tokens` tells him its name. No id, resource, date, filter, or first or last characters of a value, and nothing at all about a token outside the prefix. When all is well it prints one line.

It fails closed: a refused request, an unreadable answer or a missing credential is red.

**It must not be one more red line in a red run.** PR 2 waits until `drift.yml` has had a green run on `main`; the other thread has that work. From then on a red drift means something, and GitHub's email about it is news. It stays in `drift.yml` rather than a workflow of its own because `production-plan` already refuses when that one is switched off.

**The credential, which is Stephen's choice.** None of the tokens CI holds can read tokens. Recommended: an eleventh token, `polyphony-token-reader`, with **API Tokens Read and nothing else**, for 90 days, made by the bootstrap and stored only in the `drift` environment.
- *What it could tell a thief,* about **every Cloudflare token he has, those for his other accounts included**: its name, permissions and last use; the ids of the accounts, zones and buckets it reaches; any address filter; its own id, which for an R2 token is the S3 access key id; and the first and last few characters of its value. Never a whole value, and it can change nothing.
- *What is new in that* is the reach beyond this project's account. Within it, `drift` already holds more.
- *Why that is acceptable:* `drift` runs only on `main`, and already holds the passphrases that open all three states, which are worth far more. The job that has the reader runs nothing but our own script.
- *What it buys:* a widened or broken production token is known within a week, not at the next release or never.

Its own spec is checked like the others.

**Where the user id comes from.** The reader's policy must name his Cloudflare user. The bootstrap asks Cloudflare which token it is using (`/user/tokens/verify`), reads that token, and takes the user from its own policy. The weekly look does the same with the reader. A user policy can only name the token's own user, so this can't be pointed at someone else. It is part of the read-only pre-check: anything but exactly one user stops the run before the first write.

*Alternatives considered:*
- *No new token; the check runs only when he runs the bootstrap* (`--check-tokens`, which PR 1 adds anyway). Nothing new to steal or renew, but nobody looks between runs, which acceptance line 3 asks for.
- *Give drift's existing token the permission.* One token fewer, but a widened one, and it is used by OpenTofu and its providers. The story warns against it.
- *Try each token against the API.* A write permission can't be tested without writing, and an extra one never shows.
- *Account-owned tokens.* See Research.

If Stephen prefers no new token, PR 2 isn't built and acceptance line 3 becomes that command. PR 1 is the same either way.

### With the other two
| Matter | Who |
| --- | --- |
| Order on `bootstrap.mjs`, `settings.json` and `config.mjs` | One PR open on these files at a time: OPS-0005 PR 5, then PR 1 here, then OPS-0007's PRs 1 to 3, then PR 2 here. OPS-0007's PRs 4 and 5 come later and don't hold this up. PR 1 here doesn't touch `settings.json`. **OPS-0007 PR 1 has a date: it starts by 25 January 2027 whatever else has merged. If this story is late, it goes first** and PR 1 rebases |
| Backblaze's keys | Not Cloudflare tokens, so outside this story. Their permissions are OPS-0005 PR 5's to check |
| "Each token has the permissions of its spec", in OPS-0007's `--rotate tokens` pre-flight | It calls `tokenFindings`, and lets an expired or missing token through. Whichever PR lands second joins them |
| State tokens that expired, are gone or lost a copy | OPS-0007 PR 1 clears all three. It changes the command those findings name |
| A job that is running while its token is rolled | It loses the token midway, today as well. OPS-0007 PR 1 brings the wait for running jobs; `--rotate <name>` and the roll for a missing secret use it from then on. Until then the runbook says to look first |
| The reader's own expiry | PR 2 here adds its row to `inventory.json`, whose gate check insists, and to `--rotate tokens`, which then renews eleven |
| Expiry dates | OPS-0007 works them out from when GitHub last wrote each secret. The reader could read Cloudflare's real dates. Offered to that story, not assumed here |

### The chain
| PR | What | Code / tests (lines) |
| --- | --- | --- |
| 1 | The shared module, correcting everything the spec fixes, state tokens sorted in the pre-check and corrected, the order around each write, whole lists, `--check-tokens`, the steps by hand | 250 / 390 (about 60 more moved) |
| 2 | The reader token and its inventory row, the `tokens` job, runbooks | 130 / 210 |

PR 1 is over the 400-line budget because the order around a write and the comparison it uses can't be tested apart.

Both are Owner paths, so each is Stephen's merge. **His steps by hand:**
1. Before PR 1 merges, `bootstrap.sh --check-tokens` from its branch. Read-only, about a minute. It is the first look at how Cloudflare reports an R2 token.
2. Before PR 2 merges, the bootstrap from its branch, as for any change to the tokens. It makes the reader and ends with the same check over all eleven. Drift is red until the merge, because `main` doesn't know the new name yet; the runbook says so for every change to a token's spec.

## Contexts and paths
Platform only. Glossary: none.

`development/scripts/infra/lib/{token-policies,state-bootstrap}.mjs`, `development/scripts/tests/infra/**`, `development/scripts/bootstrap/bootstrap.sh`, `development/scripts/bootstrap/lib/{bootstrap,state-rotation}.mjs`, `development/scripts/tests/bootstrap/**`, `development/scripts/deploy/token-check.sh`, `development/scripts/deploy/lib/{token-check,config}.mjs`, `development/scripts/deploy/inventory.json` (OPS-0007 makes it), `development/scripts/lib/workflow-policy.mjs` and its tests, `development/scripts/tests/deploy/**`, `development/scripts/repo-settings/settings.json` and its tests, `.github/workflows/drift.yml`, `development/runbooks/{bootstrap,deploy}.md`, `development/threat-model.md`, the new decision's file.

## Changes to the story
| What | Before | After | Reason |
| --- | --- | --- | --- |
| paths | | the list above | The shared module, `settings.json`, one file per decision |
| acceptance 1 | names only the bootstrap's specs | adds "for the four API tokens, the six state tokens and the reader" | State tokens were outside it |
| acceptance 2 | "every permission group's scopes include its policy's scope" | "its permissions, scopes and resources are exactly its spec's", and "before its value is stored" | One rule covers more; a bad token never reaches CI |
| acceptance 3 | "a deploy token whose permission group has drifted to the wrong scope" | "any of the bootstrap's tokens that differs from its spec" | Same check |
| acceptance, new | | "Given a run that stops at any comparison or write, when the bootstrap runs again, then every API token works and GitHub holds its value, and no state token that GitHub holds any copy of was made, rolled or deleted" | A stop after a roll could break a working token |
| acceptance, new | | "Given any finding, when the Owner runs the command it names, then the finding is gone; where there is no command yet, it gives the steps by hand" | A finding nobody can clear blocks every run |
| acceptance, new | | "Given a root with some but not all of its state credentials, when the bootstrap runs, then it stops before any change and names what is missing" | A half-stored credential would mix old and new |
| acceptance, new | | "Given `--check-tokens`, when the Owner runs it, then it compares every token and changes nothing" | A look before anything merges |
| acceptance, new | | "Given more tokens than one page holds, when the bootstrap looks for one, then it finds it, and two with the same name stop the run" | State of the world, 4 |
| security, new | | "Given the weekly check's credential, then it can read tokens and change nothing, and it is in the `drift` environment only" | The new token |
| security, new | | "Given any outcome of the check, then the public log holds only token names the code knows, and no id, resource, date, filter or part of a value" | The reader sees all his tokens |
| security, new | | "Given the drift workflow, then only the `tokens` job gets the reader, and no OpenTofu process does" | Its providers are other people's code |
| security, new | | "Given a token edited to have no expiry, a longer one, an address filter or a start date, then the check fails" | D-47 asks for an expiry |
| Interface | `assertTokenScopes(token, groups)` | `tokenFindings(token, spec, groups, ids, now)` | Drift |
| tasks | pin #71's check; record the Dec 11 repair | the first is done; the runbook gets one line on the repair, how to read a finding, the steps by hand, and that a production run approved while a token is being replaced refuses and needs its approval again | Already pinned |

## Decision impacts
One new PROPOSED entry, written after APPROVE, so **the PR waits for Stephen**: *a read-only token that can read tokens checks CI's tokens weekly*. It amends D-47's list of CI credentials, and says what a thief of it would learn, in the words above. CI still can't make or change a token.

## Threat model wording
For the build's PR 2 to add to B9 (operator and CI to Cloudflare):

> A token changed by hand, or made with a group at the wrong scope: the bootstrap reads back each token it writes, and drift compares all of them with their specs once a week. The credential for that reads every token the Owner has, never a whole value, and can change none; only the `tokens` job of `drift` gets it.

Accepted risk to propose with it: *someone with code running in that job, or holding its credential, could learn for every Cloudflare token the Owner has, those for his other accounts included: its name, permissions, last use, address filter and id, the accounts, zones and buckets it reaches, and the first and last few characters of its value.*

## Attacker scenarios
- **A widened token:** a write permission added to each read-only token; a second zone or bucket added to a policy; a zone-scoped group in an account policy, and the reverse; a nested or wildcard resource; no expiry or a longer one; an address filter; a start date to come. Each is a named finding.
- **A look-alike:** a second `polyphony-deploy-production`; a `polyphony-` token with no spec; a `polyphony-` name the code doesn't know, terminal codes or a workflow command in it, which is counted and not printed.
- **The wrong hands:** a test reads `drift.yml` and `config.mjs` and finds the reader in the `tokens` job only.
- **Leakage:** a 403 on a single token, whose id is in the path; planted values, ids, prefixes and suffixes, and a token for another account, are looked for in every output, on success and on each failure.
- **Silence:** the reader missing, expired, refused, or answered with an empty or shortened list is red, never green.
- **Lying lists:** a `total_count` that is never reached ends with an error, not an endless loop.

## Test plan
Security lines first, with the bootstrap's existing fakes. PR 1: a table of near-miss tokens for `tokenFindings`; a property test that a token made from a spec has no findings and any single change gives at least one; a stop at each comparison, delete and write in the table above, for an API token, followed by a second run that ends with a working value in GitHub. **Every near-miss token is given to the command its finding names, and ends with no findings**, for an API token and a state token; a fake Cloudflare that keeps a left-out field ends in the second row's text, with the old value still working. The state step: a stop between any two copies on a new install, once with a state in the bucket and once without, then a second run that changes nothing and names the missing copies; each single copy, token and passphrase missing from a complete root, with no write sent; a stop before the values are returned leaves no token behind. The staging rotation: a finding in `preflight` changes nothing, an expired or missing token included. **The fake Cloudflare hides expired tokens unless asked and refuses to renew one.** An expired leftover beside an active token is no finding; a first install and the run that adds the reader make what has neither token nor secret; an API and a state token expired together are named in that order. `--check-tokens` sends no request but reads. The moved functions keep their tests unchanged. PR 2: `token-check.sh` with a fake API for each outcome. After the merge, one drift run started by hand and green.

## Risks and questions
- **How Cloudflare reports an R2 token's policy** hasn't been seen; only what the bootstrap sends has. If it reads back in another form, a good token would look wrong. His `--check-tokens` run from PR 1's branch shows it before anything depends on it. The same goes for the reader's user policy, in PR 2's run.
- **Whether API Tokens Read may be given to a token made through the API** isn't stated. The pre-check finds out before any write. If not, PR 2 isn't built and the command stays.
- **Until OPS-0007 PR 1, an expired or half-stored state token means steps by hand.** The bootstrap stops at them today too, later and with less to go on. That PR is due before those tokens run out.
- **PR 2 waits for others:** a green drift run on `main`, and OPS-0007's PRs 1 to 3. PR 1 is useful without it.
- **For Stephen:** the reader token, yes or no (yes recommended), given by merging this plan; then the two steps above.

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

### Round 2: CHANGES (top tier, 2026-12-23)

Seven of round 1's nine findings are settled: 2, 3, 4, 6, 7, 8 and 9. Finding 1 is settled for the API tokens but not for the state tokens, and the answer to finding 5 brought a new gap. Both gaps are in PR 1. The reader token, its job and the choice put to the Owner need no more work.

**The API token roll, stopped at each point** (checked against `runBootstrap`'s token loop, `checkJob` and `deploy_init`):

| Point | GitHub and Cloudflare | A job that starts then | A plain re-run |
| --- | --- | --- | --- |
| Before the delete | the old value, working | works | tries again |
| Deleted, not rolled | no secret; the old value still valid but held nowhere | refuses, naming the missing secret, before it plans or changes anything. No repository secret can stand in: `settings.json` allows none | rolls |
| Rolled, not stored | no secret | the same | rolls again |
| Stored, last comparison fails | the new value, working | works | compares again, no roll |

So deleting first is right for the four API tokens and the reader, which each have one copy.

1. **For five of the new findings, the command the plan names corrects nothing, and the bootstrap then stops on every run** (Approach 1, "the command that corrects any of our tokens is `bootstrap.sh`, with nothing added").
   - `ensureTokenPermissions` compares policies only. If they match, it returns without a write. If they don't, its PUT sends back the token's own status, address filter, start date and expiry (`bootstrap.mjs`, `realCf`). `rollToken` keeps the first three too.
   - So a token edited to have an address filter, a start date to come, a disabled status, no expiry or a longer one is found by the comparison and never corrected. The plain run fails at that token each time, before the steps after it. `--rotate <name>` fails as well for a filter, a start date or a status, because the comparison comes before the roll. Today such a token doesn't stop the bootstrap, so this would be a step back.
   - Two more findings have the wrong command. *A spec with no token:* while its secret is still in GitHub, a plain run skips an API token, and never calls the state bootstrap for a state token. *An expired token:* it needs a roll, not a correction.

   *Passes when:* the plan says that correcting a token writes everything the spec fixes (policies, status, no filter, no start date, an expiry within the spec's life) with the value kept; each kind of finding is paired with a command that clears it, a missing token and an expired one included, for an API token and for a state token; and a test takes each near-miss token, runs the named command and ends with no findings. If a state token has no such command until OPS-0007 PR 2, the finding says so and gives the steps by hand.
2. **A state token's repair covers only the case where GitHub holds none of it, and it can delete a token before it knows it can finish** (the table's "Make a token" row; `state-bootstrap.mjs`; `stateSecrets` and `put` in `bootstrap.mjs`).
   - *Some copies stored.* A state token is stored as a key id and a secret, and most read-only ones in two environments. The run writes them one at a time. After a stop in between, GitHub holds part of it, so "holds nowhere" is false and the run stops as today at "exists but its credentials weren't given".
   - *Remaking it isn't enough.* `put` skips a name that is already there. The old copy would stay beside the new one, and a job would hold a dead key. The same skip can leave two environments with different passphrases for one root.
   - *The passphrase.* `main()` calls the state bootstrap with no `known` values. Once a root has state, it stops at "already exists; pass the passphrase", which comes **after** the token step. With delete-and-remake in that step, the run would delete the token, make another, then stop and lose its value.

   This breaks the plan's own new acceptance line ("a run that stops at any comparison or write"), and its test plan would meet it halfway through the build.
   *Passes when:* the plan says how the run tells that a state token is incomplete (any copy missing, not all); that the repair overwrites **every** copy of that token; that a root's passphrase is left alone when all its copies are there; that a missing passphrase for a root with state refuses before any token is deleted, made or rolled; and that delete-first is for tokens with one copy, or how it works for several, since OPS-0007's `--rotate tokens` will roll these through the same function. The stop tests include one between two copies, once with state in the bucket and once without.

**Round 1's findings, checked**
- *2, the user id:* the source is named for both uses and is in the pre-check. Cloudflare's docs list API Tokens Read or Write for reading a token.
- *3, the credential's reach:* only the `tokens` job gets it, `infra` and `settings` never do, `config.mjs` and `workflow-policy.mjs` are in the paths, and a test reads the workflow.
- *4, red in a red run:* PR 2 waits for a green drift run, and `production-plan` does refuse while `drift.yml` is off (`cli.mjs`, `drift-enabled`).
- *6 and 7, what is learnt and what is printed:* the wording matches the documented answer. The public log prints only names the code holds and counts the rest.
- *8, `--check-tokens`:* read-only as planned, runs alone, and has a test that it sends only reads. Its branch in `main()` must come before `runBootstrap`, whose first steps write.
- *9, the order and the inventory:* both fixed.

**Non-blocking**
- A job already running when a token is rolled loses it midway, perhaps in the middle of an apply. That is so today. OPS-0007 PR 2 brings a check for running jobs: use it for `--rotate <name>` and the missing-secret roll too, or add a runbook line until then.
- A production run approved during the gap refuses and needs its approval again. One line in the runbook.
- On the repairing re-run the secret is already gone, and `gh secret delete` fails on a missing one. Delete only when it is listed. The fake already fails this way.
- For `--rotate staging-state`, put the comparison in `preflight`, so a finding is reported with the other gaps under "nothing was changed".
- `--check-tokens` prints names the code doesn't know on the Owner's terminal. Strip control characters there too.

#### Not checked
- Whether Cloudflare lets the "Create Additional Tokens" token grant API Tokens Read, and how an R2 or a user policy reads back. The plan says when each is found out.
- What Cloudflare's token update does with a field left out: its docs don't say. Finding 1's fix should send each field, or see it in the read-back.
- That finding 2's stops happen as described on real services. Read from the code, not run.
- OPS-0005 PR 5's code. The order is taken from the plans.
- No test, gate or script was run. TON-0006, in the same pull request, has its own reviewer.

### Round 3: APPROVE (top tier, 2026-12-23)

Both of round 2's findings are answered in a way that can be built. One row of the first answer, "Expired", rests on something Cloudflare's docs contradict (item 1 below). It fails safely: the run stops, and the only value involved is already dead. The fix is technical and needs no choice from the Owner, so it goes into the build instead of holding the plan.

**Round 2, finding 1: a command for each finding**

| Finding | Does the command work? |
| --- | --- |
| Permission, resource, effect, disabled, address filter, start date, expiry | Yes, as far as the docs go. Cloudflare's update takes `name`, `policies`, `status`, `condition`, `not_before` and `expires_on`. Its answer has no value, and changing a value is a separate call (`/value`), so the value is kept. An R2 key is the token's id and a hash of its value, so a state token's stored copies keep working. What a left-out field does isn't documented; the read-back and the second row cover that |
| Still there after `bootstrap.sh`; no token (API) | Yes. With no token of that name, `--rotate <name>` makes one and overwrites the secret |
| A copy missing (API) | Yes: `runBootstrap` rolls a token whose secret isn't listed |
| Expired | **Not as written**: item 1 |
| State tokens, other rows | The steps by hand, which the finding names. Item 3 says what they must include |

**Round 2, finding 2: state tokens.** Settled. The three rows cover every mix of tokens and copies. `put`'s skip can't mix old and new, because a token is made only where no copy exists. A complete root's passphrase isn't touched. The state step returns nothing until every new root is made and fenced, and it deletes only what that run made. A stop while the copies are being written lands in the third row, which stops before the first write and names what is missing. Deleting the secret first is now for tokens with one copy only.

**To carry into the build.** Put these in the plan with the story update. PR 1's code review checks each one.

1. **Cloudflare's list leaves expired tokens out unless asked.** `GET /user/tokens` has `include_expired`, false by default, and even then returns only "recently-expired" ones. `findToken` doesn't send it, so an expired token looks like one that doesn't exist. `--rotate staging-state` then refuses in its `preflight` with "Cloudflare has no token named ...", so the command the table names can't clear that finding. The docs also don't say that an expired token can be renewed; OPS-0007's plan never tries, for that reason. The planned fake would hide all this.
   *Passes when:*
   - the lookup asks for expired tokens too;
   - an active token wins over an expired one of the same name, so a leftover isn't "two tokens with the name";
   - an expired API token is deleted and made again, not rolled;
   - an expired staging read-only token either gets the same inside `--rotate staging-state`, or its finding gives the steps by hand;
   - the fake hides expired tokens by default, and refuses to renew one.
2. **"A missing token stops a plain run" must mean missing while GitHub still lists its secret.** Read literally, it would stop a first install and the Owner's run that makes the reader in PR 2. No token and no secret means make it, as the "Make an API token" row says. The pre-check also reads secrets before the settings have created the environments: on a first install a missing environment holds none (`pepperState` already does this).
3. **The steps by hand need four more details.**
   - Make the token as a **User** API token on the R2 page. An Account token isn't in `/user/tokens`, so the check would call it missing.
   - Make a new one and delete the old one. That page shows the key id and the secret. Rolling from the profile page gives only the token's value, and the stored secret is that value's SHA-256.
   - For staging's read-only token, also update the password store.
   - If the dashboard's 90 days ends slightly later than the spec's, `bootstrap.sh` corrects it. Allow for that in the comparison, or say so.
4. **OPS-0007 has been renumbered.** At 1a7c4f4a, `--rotate tokens` is its **PR 1**, which starts by 25 January; PR 2 is the inventory. Every "OPS-0007 PR 2" about renewing tokens or checking for running jobs should say PR 1. "PRs 1 to 3, then PR 2 here" still holds. That command now deletes a token's copies first, and makes again one that is gone, so the last paragraph on state tokens is out of date and its follow-up isn't needed.

**Suggestions**
- `--rotate <state token name>` does nothing today and says nothing. "A token named in `--rotate` is let through" should cover API tokens only, until OPS-0007 PR 1.
- `preflight`'s "run the bootstrap without `--rotate` first" is wrong advice once a plain run stops at a missing state token. Name the steps by hand.
- When API and state tokens are both missing or expired, say the order: the state tokens by hand first, then the one `--rotate` command.
- Staging's "shown once" text must be skipped when the state step ran only for other roots.

**For the Owner:** nothing new. The reader token is still his one choice, made by merging the plan, and I would also say yes.

#### Not checked
- What Cloudflare does with a field left out of a token update, and whether it lets an expired token be renewed. The docs say neither.
- How a real R2 or user policy reads back, and whether the "Create Additional Tokens" token may grant API Tokens Read. The plan says when each is found out.
- The R2 page's exact choices for expiry, and that its object permissions give exactly the group the spec names. `--check-tokens` shows it after the steps by hand.
- OPS-0005 PR 5's code. OPS-0007 was read as a plan that isn't approved yet, so its numbers may move again.
- No test, gate or script was run, and no live Cloudflare call was made. TON-0006, in the same pull request, has its own reviewer.
