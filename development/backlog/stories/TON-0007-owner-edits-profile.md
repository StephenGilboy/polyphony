---
id: TON-0007
context: Profile
epic: TON
title: The Owner edits the Profile through Tonic
status: done
type: edge
wave: null   # after TON-0005
branch: story/TON-0007-owner-edits-profile
model_tier: top
paths:
  - edge/workers/motif-tonic/**
  - edge/packages/tonic/**
  - crates/counterpoint/src/policy/**
  - crates/counterpoint/tests/policy_*.rs
  - crates/counterpoint-wasm/tests/entry_points.rs
  - edge/packages/counterpoint/test/policy.test.ts
  - edge/workers/fermata/test/**
  - edge/workers/cadence/test/**
  - edge/workers/cadence/vitest.config.ts
  - development/scripts/deploy/**
  - development/scripts/environments/**
  - development/scripts/tests/deploy/**
  - development/scripts/tests/environments/**
  - development/scripts/bootstrap/**
  - development/scripts/tests/bootstrap/**
  - development/scripts/repo-settings/settings.json
  - development/templates/profile-content/**
  - development/runbooks/bootstrap.md
  - development/runbooks/deploy.md
  - development/live/tonic/**
  - infra/roots/**
  - infra/modules/**
  - .github/workflows/deploy.yml
  - .github/workflows/drift.yml
  - development/threat-model.md
  - development/review/abuse-cases.md
  - requirements/decisions.md
  - requirements/decisions/**
  - development/scripts/tests/live/**
  - development/backlog/followups/**
  - GLOSSARY.md
  - development/self-hosting.md
  - development/architecture.md
  - development/scripts/tests/affected/cases.py
depends_on: [TON-0005]
decisions: [D-34, D-35, D-37, D-48, D-49, D-50, D-51, D-230, D-231, D-232, D-233, D-351]
blocked_by_oq: []
acceptance:
  - "with an Owner Grant, tonic.draft_profile stores a whole Profile document as the draft after TON-0001's parser and the secret-pattern net accept it, and answers the diff against the current version"
  - "tonic.draft_profile answers every parser and net finding by path and rule, and stores nothing, when the document is refused"
  - "tonic.publish_profile signs the draft's version and the pointer with Tonic's own key and makes it current; publishing the current version again writes nothing"
  - "tonic.rollback_profile makes an earlier stored version current again; tonic.profile_versions lists the stored versions, newest first, with the current one marked"
  - "tonic.withdraw_version deletes a stored version at once and refuses the current one"
  - "no Tool, Visitor or Owner, ever serves the draft through tonic:read"
  - "the content source, its workflow template, the publish command and the bootstrap's Tonic step are retired, with their variables and secrets"
security:
  - "Given a Public Grant, when it calls any profile-writing Tool, then Cadence refuses it as not granted and Tonic writes nothing"
  - "Given claims that name tonic:write but are signed by another key, or for another environment, when they reach Tonic, then it refuses and writes nothing"
  - "Given a draft holding a contact detail or a token shape, when drafted, then it is refused by rule and path and the value never appears in the answer or the log"
  - "Given a forged version or pointer written straight into KV, when Tonic reads it, then its signature fails and Tonic answers Unavailable"
  - "Given a draft stored but not published, when a Visitor calls any tonic:read Tool, then the answer is built from the current version only"
  - "Given a publish whose expected current version is no longer current, when called, then it refuses and writes nothing"
  - "Given a draft planted straight into KV, when the Owner publishes a version, then Tonic signs only bytes whose SHA-256 is that version and that pass the parser and both nets again, and otherwise refuses and writes nothing"
  - "Given a draft argument larger than the size cap, when drafted, then it is refused before parsing and nothing is stored"
tasks:
  - outlined by the plan; a new decision amends D-48 (the Profile is written through Tonic by the Owner) and supersedes D-231..D-233's content source
---

## Intent
Stephen keeps his Profile in one place: Tonic itself. Once Tonic is live, he (or his agent, over MCP with his Owner Grant) drafts a change, reads the diff, publishes it or rolls it back. No second repository, no publish step outside Tonic, no paid GitHub plan.

## Notes
DECIDED by Stephen, Dec 13 (card): "Owner-only edit Tools in Tonic", replacing the private content source and D-342's GitHub Pro route (never merged). D-48 had rejected "an admin write Tool behind a Private scope (a write path into a public Motif for little gain)"; the gain is now one place to edit, and the cost of a second place showed when GitHub's plans made the content source's environments unavailable on a private repository. Each environment keeps its own Profile (no staging-to-production promotion): the Owner's review is the diff read before publishing.
