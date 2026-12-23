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
  - development/scripts/**
  - development/runbooks/motif-kit.md
  - edge/packages/motif-kit/**
  - development/threat-model.md
  - README.md
depends_on: [KIT-0003, KIT-0004]
decisions: [D-06, D-40, D-130, D-405, D-407]
blocked_by_oq: []
acceptance:
  - "the kit's version lives in one file of its own, and packing writes it into the package"
  - "Given a kit version on main with no release, when that commit has passed a full check, then the workflow publishes motif-kit-v<version> with the kit, the starter and their SHA-256 list"
  - "Given a kit version that already has a release, when the workflow runs, then it does nothing and says so"
  - "after publishing, a clean job starts from the starter on the release, installs the kit from its public address with the current npm, and passes the starter's tests"
  - "the runbook takes a new author from an empty folder to passing tests"
  - "Given a run that stopped half way, when it runs again, then it finishes the same release"
security:
  - "Given a pull request that changes the kit's version file or its workflow, when it is labelled merge-ready, then the merge lane leaves it for the Owner, by its own list of paths"
  - "Given a pull request, a fork or any branch but main, when the workflow is triggered, then it publishes nothing"
  - "Given the job that may write releases, when it runs, then it holds no deploy secret, installs nothing, and only attaches files built by a job that can't write"
  - "Given immutable releases switched off in the repository's settings, when the workflow runs, then a first job that can only read settings says so and no release is made"
  - "Given immutable releases switched off between two kit releases, when the drift check runs, then it reports it"
  - "Given a kit whose packed files name a private Motif, an email address or a machine's path, when it is packed, then the build fails"
  - "Given a Contract version that production's Cadence doesn't have yet, when a kit using it would be published, then the workflow refuses"
tasks:
  - "PR 1: the version file on the merge lane's Owner list, immutable releases in the repository settings and their drift check"
  - "PR 2: the workflow, its script and tests, with no version to publish"
  - "PR 3: the runbook, the README line and version 0.1.0, which waits for Stephen"
---

## Intent
Until the kit is published, no other repository can use it. Its release has to be one that nobody, including us, can change under a Motif that already depends on it.

## Notes
- Immutable releases are already on for this repository (checked 2026-12-23), so the draft is filled first and published last.
- No new secret, token or Cloudflare access. `GITHUB_TOKEN` can't read the immutable-releases setting (it needs admin read), so the first job uses the existing `GH_SETTINGS_READ_TOKEN` in the `drift` environment and hands on only yes or no. The publishing job never sees that token; it has `GITHUB_TOKEN` with `contents: write` and nothing else.
- The version has its own file (`edge/packages/motif-kit/VERSION`) so that ordinary dependency updates to the package's `package.json` don't wait for Stephen. The list is `OWNER_PATHS` in `development/scripts/lib/merge_lane.py`.
- The plan names the source and the read permission for two facts: that this commit passed a full check (D-363: a merge alone isn't one, so publishing follows a nightly, manual or pre-production run), and which Contract version production runs.
- The clean job after publishing is phase 1's done test.
- Takes over what the CTR epic planned as release tagging for private repositories.

## Out of scope
The npm registry and a licence for other authors (FU-897). Running the last kit against a new Cadence (FU-896).
