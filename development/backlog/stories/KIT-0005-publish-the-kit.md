---
id: KIT-0005
context: Platform
epic: KIT
title: Publish the Motif kit on an immutable GitHub release
type: security
wave: null   # after KIT-0004
branch: story/KIT-0005-publish-the-kit
model_tier: top
paths:
  - .github/workflows/motif-kit.yml
  - .github/workflows/check.yml
  - development/scripts/motif-kit/**
  - development/scripts/lib/merge_lane.py
  - development/scripts/repo-settings/**
  - development/scripts/bootstrap/**
  - development/scripts/tests/**
  - development/review/risk-paths.toml
  - development/runbooks/motif-kit.md
  - edge/packages/motif-kit/**
  - development/threat-model.md
  - README.md
depends_on: [KIT-0003, KIT-0004]
decisions: [D-06, D-40, D-130, D-172, D-313, D-363, D-405, D-407]
blocked_by_oq: []
acceptance:
  - "one file, edge/packages/motif-kit/RELEASE, says which version to publish or the word none, and packing takes the version from it"
  - "Given a merge to main that changes that file from none or an older version to a new one, when the workflow runs, then it checks, builds and packs that commit, waits for Stephen's approval, and publishes motif-kit-v<version> with the kit, the starter and their SHA-256 list"
  - "Given the approval request, when Stephen opens it, then it shows the version, the commit and each file's SHA-256"
  - "Given the word none, or a version that is already published, when the workflow runs, then it publishes nothing, asks for no approval and says why"
  - "Given a run that stopped half way, when the same run is started again, then it publishes the same commit's files under the same version"
  - "after publishing, a clean job starts from the starter on the release, installs the kit from its public address with the current npm, and passes the starter's tests, motif check and motif release"
  - "Given a missing environment, key, tag rule or setting, when the pre-flight runs from Stephen's machine, then it lists everything missing at once and changes nothing"
  - "the runbook takes a new author from an empty folder to passing tests"
security:
  - "Given a pull request that changes the RELEASE file, the workflow, the packing or publishing scripts, or any other repository file that decides the version, the tag or whether to publish, when it is labelled merge-ready, then the merge lane leaves it for the Owner, and a test over the workflow and its scripts fails when one of them isn't on the lane's list"
  - "Given a workflow changed on a branch that asks for contents write, when it creates a motif-kit-v tag or publishes a release under one, then GitHub's tag rule refuses, whatever the workflow file says"
  - "Given a collaborator who pushes such a tag or calls the API for one, when the rule is as settings.json has it, then GitHub refuses"
  - "Given the key the tag rule lets through, when a job outside main or before Stephen's approval asks for it, then GitHub doesn't hand it over"
  - "Given a tag rule, environment or immutable-releases setting that is off or differs from settings.json, or a write deploy key that isn't ours, when the drift check runs, then it reports it; and when the workflow runs with immutable releases off, then it stops before the approval"
  - "Given commits that reached main after the one that set the version, when the kit is published, then nothing of theirs is in it"
  - "Given a draft or a tag already there under the version, when the publishing job runs, then it throws the draft away and fills a new one, refuses a tag on any other commit, and reads every file back and compares its SHA-256 with this run's build before it publishes"
  - "Given the publishing job, when it runs, then it holds only that key and its own token, installs nothing, and runs only scripts on the Owner's list"
  - "Given the packing job, when it runs, then it starts from a clean checkout of public main with no secret and no private input, packs only the files KIT-0003 lists, and fails on an email address or a machine's path without printing it"
  - "Given the check called from this workflow, when it plans, then it plans everything, and a check started any other way plans as it does today"
  - "Given a Contract version that production doesn't run yet, when a kit using it would be published, then the workflow stops before the approval"
tasks:
  - "before PR 1, with Stephen's yes: try the tag rule and the key on a tag pattern no kit uses (see Notes)"
  - "PR 1: the RELEASE file saying none; the Owner list, risk-paths.toml and their test; the environment, tag rule and immutable releases in the repository settings, the bootstrap, the pre-flight and the drift check"
  - "PR 2: the workflow and its scripts, with RELEASE still saying none"
  - "PR 3: the runbook, the README line and RELEASE set to 0.1.0, which waits for Stephen"
---

## Intent
Until the kit is published, no other repository can use it. Its release has to be one that only Stephen can let out, and that nobody, including us, can change under a Motif that already depends on it.

## Interface
One run, on the push that merged the change to `RELEASE`, so every job has the same commit:
1. **Look.** Did this commit change `RELEASE` to a version with no release? Are immutable releases on (read with `GH_SETTINGS_READ_TOKEN` in `drift`)? Does production run this Contract version?
2. **Check.** Every gate step on this commit, by calling `check.yml` from this run with a full plan. The production deploy's way (`full_check.py`) can only start a check on `main`'s tip, which may have moved on.
3. **Pack.** No secret, read-only token.
4. **Publish**, in a new environment `motif-kit`: `main` only, Stephen the only reviewer, no admin bypass, and prevent self-review off, because his own merge starts the run and he couldn't approve it otherwise. It holds one secret, a deploy key made by the bootstrap. After his approval: fill a draft, push the tag with the key, read the files back, publish.
5. **Prove.** The clean job, with no secret.

## Notes
- **Why a tag rule.** An environment protects only the secrets inside it. A branch's own copy of a workflow can ask for a token that writes releases (D-172), so the approval alone would stop nobody. A ruleset on `motif-kit-v*` that restricts creating, moving and deleting tags holds whatever a workflow says. Its only bypass is a deploy key. Neither a workflow's own token nor an administrator is on it.
- **Not tried yet, and the story starts by trying it.** From GitHub's docs, read 2026-12-23: tag rulesets have a creation rule; the REST API lists deploy keys as a bypass, while the guide's list leaves them out; the bypass is for any deploy key, not one. The trial uses the pattern `motif-kit-trial-*` and must show four things: a workflow token can neither push such a tag nor publish a draft under one; an administrator's push is refused; the key's push works; and a release can then be published on that tag with the workflow's token. It changes repository settings, so it waits for Stephen's yes, and it is undone afterwards.
- **If the key can't be a bypass,** the bypass is Stephen's own administrator role, the workflow stops at a filled draft, and he publishes it with a script that does step 4's checks first. Everything else in this story stays.
- **What is left (accepted risk, D-405).** While agents use Stephen's login (D-172's fallback), that login could approve the run or change the rule. It ends when agents have their own account, which has write access but is neither a reviewer nor an administrator.
- **This story's own plan must settle four things** (plan review round 3 in `epics/KIT.md` gives the reasons; its reviewer refuses a plan without them):
  1. *Who may pass the tag rule can't be seen by the weekly check.* GitHub shows a ruleset's bypass list only to someone who can change the ruleset, and `GH_SETTINGS_READ_TOKEN` can't. The check never reports that list as matching when it couldn't read it, and uses what a reader does get: the ruleset's `updated_at` against the value recorded when the settings were applied, and `current_user_can_bypass`. The pre-flight, with Stephen's login, compares the list. No job gets a token that can write settings. D-405's "checked for drift" is corrected in the same PR.
  2. *Once the tag exists, the tag rule protects nothing.* The files are read back before the tag is pushed, and publishing is the very next call (this replaces the order in step 4). A run that fails after pushing the tag removes it with the key. The published files are compared once more, and a difference fails loudly. The drift check reports a `motif-kit-v*` tag with no release. The threat model says what remains.
  3. *`main`'s workflow files may change while the approval waits.* GitHub then may refuse the workflow's token when it creates or updates a release on the older commit. The trial also publishes from a commit behind `main` whose workflow files differ, and the plan fixes the order of calls from what it shows.
  4. *The fallback above is weaker.* With it, a session using Stephen's login could push the tag with no approval to give and no rule to change. If the trial leads there, D-405 and the accepted risk are rewritten for it, and Stephen merges that before PR 1's settings are applied. The builder can't make that swap alone.
- Releases can still be deleted, which breaks every install that uses one and burns its name for good. The runbook says never to.
- Files pass from the packing job to the publishing job as a run artifact. Only the actions in `settings.json` may run, and downloading isn't among them, so the script fetches it with the job's token, or that list grows.
- Production's Contract version is read from the commit of the newest successful production deploy. The plan names the call and its read permission.
- Takes over what the CTR epic planned as release tagging for private repositories. The clean job is phase 1's done test.

## Out of scope
The npm registry and a licence for other authors (FU-897). Running the last kit against a new Cadence (FU-896). Checking packed files against a list of private names: this repository is public, so the list couldn't be in it, and the packing job has no private input to leak.
