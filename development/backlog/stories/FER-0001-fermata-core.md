---
id: FER-0001
context: Access
epic: FER
title: Fermata Worker and its access rules - Subjects, Sign-in link and Grant lifetimes
status: done
type: security
wave: 7
branch: story/FER-0001-fermata-core
model_tier: top
paths:
  - crates/counterpoint/src/lifetime.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/tests/lifetime_*.rs
  - crates/counterpoint-wasm/src/**
  - edge/packages/counterpoint/**
  - edge/workers/fermata/**
  - GLOSSARY.md
  - crates/counterpoint/src/error.rs
  - crates/counterpoint/schema/**
  - crates/counterpoint/tests/schema_export.rs
  - crates/counterpoint-wasm/tests/**
  - crates/counterpoint-wasm/schema/**
  - edge/pnpm-lock.yaml
  - development/scripts/deploy/held.json
  - development/scripts/tests/deploy/unit/workers.test.mjs
  - development/backlog/followups.md
  - development/backlog/pr-notes/FER-0001.md
  - requirements/decisions.md
  - development/backlog/stories/FER-0001-fermata-core.md
depends_on: [CTR-0005, INFRA-0006, CAD-0002]   # INFRA-0006: the Subject pepper and the SubjectId derivation and vectors FER-0001 reuses; CAD-0002: both change Counterpoint (crates and @polyphony/counterpoint)
decisions: [D-07, D-08, D-09, D-11, D-24, D-25, D-26, D-27, D-30, D-32, D-34, D-35, D-39, D-46, D-104, D-06, D-197, D-206, D-207, D-240, D-241]
blocked_by_oq: [OQ-03]
acceptance:
  - "Given a Sign-in link created now, when it is checked before its lifetime ends and has not been used, then it is usable; after its lifetime, or once used, it never is again (property test)"
  - "Given a Grant for a Visitor and a Grant for the Owner, when their expiry is worked out, then each gets the lifetime configured for its kind of Subject, and an Access token never outlives its Grant: its lifetime is the shorter of the configured Access token life and what is left of the Grant, and none is issued when less than the library's floor remains"
  - "Given a Grant past its expiry, when Fermata asks whether it may be refreshed, then the answer is no"
  - "Given lifetimes in config, when Fermata serves its first request, then a missing lifetime, or one outside the bounds the policy sets, stops it from serving with a clear error that names the setting but not its value"
  - "Given a Visitor's email, when Fermata derives their Subject, then it normalises the email with Counterpoint, computes the HMAC with the pepper through Web Crypto, and gets the same SubjectId every time"
  - "Given the configured Owner email and Owner SubjectId, when Fermata serves its first request, then it checks that the email derives to that SubjectId and refuses to serve if not"
  - "Given the derivation vectors (crates/subject-id/vectors/subject-id.json), when Fermata's Web Crypto engine runs them in workerd, then every accepted vector gives its SubjectId and normalised address, and every refused one its refusal kind (the pepper, or Counterpoint's email reason)"
  - "Fermata's src/domain holds no IO, its shell makes no access decision of its own, and wrangler.jsonc has workers_dev and preview_urls false in every environment and no route at the top level"
security:
  - "Given the pepper secret, when Fermata imports it, then the key is non-extractable and exportKey fails"
  - "Given two environments, when the same email is derived in each, then the SubjectIds differ because each has its own pepper (D-46)"
  - "Given a Sign-in link record whose stored expiry was moved later or whose creation time lies in the future, when the rule runs on its creation time and the configured lifetime, then it is never usable after that lifetime from creation"
  - "Given a pepper in any spelling but its one (padding, standard alphabet, whitespace, 31 or 33 bytes, non-zero trailing bits), when Fermata starts, then it refuses to serve and names SUBJECT_PEPPER only"
  - "Given an Owner SubjectId of chat, empty or malformed, when Fermata starts, then it refuses to serve; it never runs with no Owner"
  - "Given an address that only looks like the Owner's (case, spaces, a Kelvin sign, a Cyrillic letter, a plus tag), when its Subject is derived, then it is never the Owner's SubjectId and subject_kind says Visitor (or the address is refused)"
  - "Given lifetimes in config with an extra member or a value as a string or a float, then Fermata refuses to serve"
  - "Given any request, when Fermata logs or answers, then no email address, pepper or SubjectId input appears"
  - "Given the pepper or the Owner settings are missing, when Fermata starts, then it fails closed and serves nothing rather than falling back to a default"
tasks:
  - lifetime.rs in Counterpoint - Sign-in link state, Grant expiry by Subject kind, refresh allowed, config bounds; property tests
  - Fermata Worker package - src/domain and src/shell, wrangler.jsonc with env.staging and env.production, Vitest Workers pool
  - SubjectId derivation in the shell - pepper as a non-extractable HMAC key, Counterpoint's normalise_email and subject_from_digest
  - startup config check for lifetimes, pepper, Owner email and Owner SubjectId (INFRA-0003's environment config)
  - WASM exports and @polyphony/counterpoint wrappers for the lifetime rules and subject_kind; importSubjectPepper and deriveSubjectId (D-241)
  - hold Fermata from deploys (development/scripts/deploy/held.json) until its config handover (FU-440)
  - Glossary entries for Sign-in link, Grant, Access token, Subject kind, Lifetimes and Subject pepper
---

## Intent
Fermata exists as a Worker that turns a verified email into a Subject and knows how long a Sign-in link and a Grant may live, with those rules in Counterpoint so no lifetime or identity decision is made in TypeScript (D-24). It is the first Fermata story; the rest build on it.

## Interface

```rust
// crates/counterpoint/src/lifetime.rs (pure)
pub enum SubjectKind { Visitor, Owner }
pub fn subject_kind(subject: &SubjectId, owner: Option<&OwnerSubject>) -> SubjectKind;
pub const ACCESS_TOKEN_FLOOR_SECS: u64; // the library's floor
pub struct Lifetimes { /* private: sign-in link, Access token, Grant per SubjectKind */ }
impl Lifetimes { pub fn from_config(json: &str) -> Result<Lifetimes, CounterpointError>; }
pub fn check_lifetimes(fields: &LifetimesFields) -> Result<(), CounterpointError>;
pub enum LinkState { Usable, Used, Expired }
pub fn sign_in_link_state(created_at: UnixSeconds, used: bool, l: &Lifetimes, now: UnixSeconds) -> LinkState;
pub fn grant_lifetime(kind: SubjectKind, l: &Lifetimes) -> u64;
pub fn grant_expires_at(granted_at: UnixSeconds, kind: SubjectKind, l: &Lifetimes) -> UnixSeconds;
pub fn access_token_lifetime(expires_at: UnixSeconds, now: UnixSeconds, l: &Lifetimes) -> Option<u64>;
pub fn may_refresh(expires_at: UnixSeconds, now: UnixSeconds) -> bool; // == access_token_lifetime(..).is_some()
```

```ts
// @polyphony/counterpoint (D-241): the pepper never enters WASM
importSubjectPepper(text: string): Promise<Result<CryptoKey>>; // non-extractable HMAC-SHA256 key
deriveSubjectId(address: string, pepper: CryptoKey): Promise<Result<{ normalised: string; subjectId: string }>>;
```

## Notes
- The epic outlined FER-0001 as "policy in Counterpoint (CTR-0005)". The Scope policy, the Owner and Subject derivation rules went to CTR-0005 because Cadence, Overture and Motifs need them too; this story keeps the Fermata-only rules (lifetimes, Sign-in link state) and builds the Worker that uses both.
- Lifetimes follow OQ-03's default until it is answered and live in config, never as figures in the repo. The bounds `check_lifetimes` enforces are the plan's to propose (for example, a Sign-in link far shorter than a Grant).
- The pepper and the Owner email are secrets; the Owner SubjectId is config (D-06, D-104). Tests use testkit values.
- D-08's `fermata_core` is now Counterpoint (D-24).
- Story updated from the approved plan (`development/backlog/plans/FER-0001.md`): the used-flag half of the old security line 3 is FER-0002's (atomic consume, FU-441); the Workers OAuth Provider's agreement with `access_token_lifetime` is FER-0004's to test (FU-442).

## Out of scope
Storage (FER-0002), the OAuth provider and routes (FER-0004), the sign-in pages and email (FER-0003), and retention (FER-0010).
