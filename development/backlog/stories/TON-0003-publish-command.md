---
id: TON-0003
context: Profile
epic: TON
title: Publish command - validated, idempotent, versioned, promote and roll back
type: infra
wave: null   # after TON-0001, INFRA-0002, INFRA-0003
branch: story/TON-0003-publish
model_tier: top
paths:
  - edge/workers/motif-tonic/scripts/**
  - edge/workers/motif-tonic/test/scripts/**
  - edge/workers/motif-tonic/package.json
  - development/templates/profile-content/**
  - infra/modules/tonic/**
depends_on: [TON-0001, INFRA-0002, INFRA-0003]
decisions: [D-06, D-15, D-33, D-35, D-42, D-46, D-47, D-48, D-49]
blocked_by_oq: []
acceptance:
  - "Given a valid Profile document, when it is published to staging, then profile/versions/<version> is written and then profile/current points to it"
  - "Given the document already current, when it is published again, then nothing is written and the command says no change"
  - "Given a new document, when it is published, then the command prints which sections and items were added, changed or removed before writing"
  - "Given an invalid document, when it is published, then nothing is written and TON-0001's error is shown"
  - "Given --rollback with a version already stored, when run, then only profile/current moves; given a version that is not stored, nothing changes"
  - "Given a version that is not current on staging, when it is published to production, then it is refused; the same version is accepted"
  - "Given a run interrupted after the version write, when it runs again, then it completes and writes nothing twice"
  - "the KV namespaces polyphony-tonic-profile-staging and -production are declared in OpenTofu, not created by the command"
  - "development/templates/profile-content holds a README, an empty document skeleton and an example workflow: push publishes to staging, production waits for a required reviewer"
security:
  - "Given a document marked synthetic, when it is published to staging or production, then it is refused"
  - "Given a run without --env, when it starts, then it refuses and writes nothing"
  - "Given a pull request in the content source, when its workflow runs, then it can validate but has no publish credential"
  - "Given the publish credential, when the command runs, then the credential never appears in output, errors or logs"
  - "Given a document whose content includes a token-like or key-like string, when it is published, then it is refused by a secret-pattern check before anything is written"
  - "Given an attacker who can push to the content source but is not the required reviewer, when they push, then production is unchanged"
  - "Given a rollback to a version that would fail today's parser, when it is attempted, then it is refused"
tasks:
  - scripts/publish-profile.ts - parse with TON-0001's domain, diff against current, write version then pointer, idempotent
  - --env staging|production required; production promote check reads staging's current
  - --rollback <version> and --dry-run
  - OpenTofu module for the two KV namespaces and the scoped token, from INFRA-0002's modules
  - development/templates/profile-content with workflow example pinned to a Polyphony tag
  - tests against local KV for every acceptance line
---

## Intent
Let Stephen change what Tonic says with one reviewed push and no manual step, with the same validation Tonic uses, a record of what changed, the guarantee that production only ever shows a version staging showed first, and a one-line rollback.

## Interface

```
pnpm --filter motif-tonic publish-profile --env <staging|production> <document.json> [--dry-run]
pnpm --filter motif-tonic publish-profile --env <staging|production> --rollback <ProfileVersion>
```

## Notes
- The content source is private and is not named in this repo (D-48). Creating it is a human-gated step (AGENTS.md); its workflow uses the template here.
- The publish credential: a Cloudflare API token limited to Workers KV writes, per environment, stored as a GitHub Environment secret in the content source, with an expiry (D-47 lists the same constraints for CI tokens). Cloudflare can't scope a token to one namespace; the plan records that as accepted risk under B10 or proposes a better way (for example a Tonic admin entrypoint reached only through a Private scope, which would be a new decision).
- The diff output appears only in the content source's private workflow logs.
- B10 in `development/threat-model.md` applies.

## Out of scope
Writing the content. Any public or MCP write path.
