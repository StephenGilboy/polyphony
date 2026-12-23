---
id: INFRA-0006
context: Platform
epic: INFRA
title: The bootstrap makes each environment's Subject pepper and sets the Owner SubjectId from it
status: done
type: security
wave: 7
branch: story/INFRA-0006-subject-pepper-bootstrap
model_tier: top
paths:
  - crates/subject-id/**
  - Cargo.lock
  - development/scripts/bootstrap/**
  - development/scripts/deploy/**
  - development/scripts/repo-settings/**
  - development/scripts/tests/bootstrap/**
  - development/scripts/tests/deploy/**
  - development/runbooks/bootstrap.md
  - development/runbooks/deploy.md
  - development/self-hosting.md
  - development/scripts/tests/self-hosting/**
  - .github/workflows/deploy.yml
  - requirements/decisions.md
  - development/backlog/followups.md
depends_on: [INFRA-0004, CTR-0005, PLAT-0008, PLAT-0006]   # PLAT-0008 last changed requirements/decisions.md; CTR-0005 brings normalise_email and subject_from_digest; PLAT-0006 (#45) shares development/scripts/deploy/**
decisions: [D-11, D-24, D-25, D-36, D-46, D-47, D-104, D-170, D-172, D-35, D-42, D-06, D-197, D-142]
blocked_by_oq: []
acceptance:
  - "Given a fresh staging or production environment, when Stephen runs the bootstrap, then it makes that environment's Subject pepper (32 random bytes), stores it as the environment's secret `POLYPHONY_SUBJECT_PEPPER`, stores the Owner email in its normalised form (this step is its only writer, so the typed form is never stored), and sets `POLYPHONY_OWNER_SUBJECT_ID` to the SubjectId derived from them"
  - "Given an environment that already has its Subject pepper and Owner SubjectId, when the bootstrap runs again, then it keeps both and says so"
  - "Given the Owner email, when the bootstrap derives the Owner SubjectId, then it uses the one SubjectId derivation (Counterpoint's `normalise_email`, HMAC-SHA256 under the Subject pepper, Counterpoint's `subject_from_digest`), and the pinned test vectors give the same SubjectIds in the Rust derivation and the deploy's check"
  - "Given the bootstrap config, then it no longer holds `POLYPHONY_OWNER_SUBJECT_ID` (an empty one left in an old config is ignored, a filled one refused); Stephen re-runs the bootstrap and has nothing else to do by hand"
  - "Given a staging or production deploy, when its Subject pepper, its Owner email and its `POLYPHONY_OWNER_SUBJECT_ID` all agree, then the deploy goes ahead"
  - "Given a commit on main with Workers that import Counterpoint's or Fugue's WASM, when the staging or production deploy prepares its runner, then it builds that WASM with the gate's own `edge-wasm` step from the pinned toolchain and `wasm-bindgen`, in a step that holds no secrets, before any Worker is bundled"
  - "Given a Worker whose generated-secrets row asks for the Subject pepper, when it is deployed, then the deploy puts the environment's `POLYPHONY_SUBJECT_PEPPER` into it once, and never makes a Subject pepper of its own"
security:
  - "Given an attacker who can read the bootstrap's terminal output, its error messages, the process list or the repo, when the bootstrap makes, keeps or uses a Subject pepper, then no output, error, argument, environment variable or committed file carries the pepper in any encoding, or the Owner email; only names and the SubjectId appear; the build and the derivation it runs get only `PATH`, `HOME` and the Rust tool homes, never a token"
  - "Given the public CI logs, when a staging or production deploy reads the Subject pepper and the Owner email, then both are masked before anything else runs, and a refusal names the variables, never their values"
  - "Given the staging or production deploy, when it runs wrangler, esbuild, the live hook or any infrastructure command, then none of them has the Subject pepper, the Owner TOTP secret or the backup codes in its environment; a Worker gets the pepper only through the 0600 bulk secret file, and only when its row asks for it"
  - "Given an environment that already has a Subject pepper, when the bootstrap runs again in any way (no flags, `--rotate POLYPHONY_SUBJECT_PEPPER`, `--rotate POLYPHONY_OWNER_EMAIL`, or a config that supplies a pepper or an Owner SubjectId), then the pepper is never replaced and the Owner SubjectId never rewritten; a config naming either is refused"
  - "Given a half-made environment (a pepper without an Owner SubjectId, or an Owner SubjectId without a pepper), when the bootstrap runs, then it refuses without making anything, and only an explicit `--rotate subject-pepper:<environment>`, confirmed by typing the environment's name, remakes it; that flag is refused when both exist"
  - "Given a Subject pepper that doesn't match `POLYPHONY_OWNER_SUBJECT_ID` (the secret replaced, the variable edited, the Owner email changed), when staging or production deploys, then the deploy refuses before applying infrastructure or deploying any Worker"
  - "Given a Subject pepper that is the wrong length, not base64url, or an Owner email that is not in its normalised form, when a deploy reads it, then it refuses rather than trimming, padding or normalising it"
  - "Given staging's Subject pepper, when it is tried against production, then it derives nothing there: each environment's pepper is made separately, and the bootstrap refuses when staging's and production's Owner SubjectIds are equal"
  - "Given an Owner email with a look-alike or non-ASCII character, surrounding spaces or capitals, when the bootstrap derives the Owner SubjectId, then Counterpoint's D-197 rules apply: non-ASCII is refused, and the SubjectId and the stored email come from the normalised form only"
  - "Given the generated-secrets manifest, when a Worker row would make a Subject pepper itself (a `random32` row for it), then the manifest is refused: the Subject pepper only ever comes from the bootstrap"
  - "Given a pull request, including from a fork, when any workflow runs, then it can't read the Subject pepper: it is a secret of the `staging` and `production` environments only, which only `main` may use"
tasks:
  - per the approved plan
---

## Intent
The deploy refuses to run until each environment has its Owner SubjectId, and a SubjectId is an HMAC of the email under that environment's Subject pepper (D-11), which nothing has made yet. Stephen's decision (2026-12-08): the bootstrap makes each environment's Subject pepper now, once, and sets the Owner SubjectId from it exactly as Fermata will later derive every SubjectId, so he re-runs the bootstrap and does nothing else by hand. Because the pepper can never be rotated without orphaning every Subject (D-142), making it, keeping it and handing it to Fermata must be safe, silent about its value and impossible to redo by accident.

## Interface
The approved plan (`development/backlog/plans/INFRA-0006.md`) fixes it: the `subject-id` crate's `derive_subject_id`, its pinned vectors, the bootstrap's pepper step and the deploy's Owner check.

## Notes
- Stephen's card, 2026-12-08: "Bootstrap makes the pepper now".
- The cloud `gh` proxy can't read Actions environment secrets or variables, so the bootstrap runs on Stephen's machine only, as it already does (D-47, D-172).
- Fermata (FER-0001..0004) isn't built; FER-0001 reuses the derivation and its vectors.
- PR #44's D-142 (two peppers) has merged, and says the bootstrap makes the Subject pepper (D-206). D-197 (email normalisation) is on main with CTR-0005.
- Found while planning: the deploy built no Counterpoint WASM, so Echo couldn't be bundled once the config check passes; this story fixes it first (plan part 0).

## Out of scope
Re-keying every Subject after a leaked Subject pepper (D-142: the Owner's call, OPS-0006/OPS-0007), changing the Owner's email after the bootstrap, Fermata itself, and the backup-code pepper (made by the deploy, D-142).
