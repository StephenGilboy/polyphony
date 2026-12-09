---
id: FER-0001
context: Access
epic: FER
title: Fermata Worker and its access rules - Subjects, Sign-in link and Grant lifetimes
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
depends_on: [CTR-0005, INFRA-0006, CAD-0002]   # INFRA-0006: the Subject pepper and the SubjectId derivation and vectors FER-0001 reuses; CAD-0002: both change Counterpoint (crates and @polyphony/counterpoint)
decisions: [D-07, D-08, D-09, D-11, D-24, D-25, D-26, D-27, D-30, D-32, D-34, D-35, D-39, D-46, D-104, D-06]
blocked_by_oq: [OQ-03]
acceptance:
  - "Given a Sign-in link created now, when it is checked before its lifetime ends and has not been used, then it is usable; after its lifetime, or once used, it never is again (property test)"
  - "Given a Grant for a Visitor and a Grant for the Owner, when their expiry is worked out, then each gets the lifetime configured for its kind of Subject, and an Access token never outlives its Grant"
  - "Given a Grant past its expiry, when Fermata asks whether it may be refreshed, then the answer is no"
  - "Given lifetimes in config, when Fermata starts, then a missing lifetime, or one outside the bounds the policy sets, stops it from serving with a clear error that names the setting but not its value"
  - "Given a Visitor's email, when Fermata derives their Subject, then it normalises the email with Counterpoint, computes the HMAC with the pepper through Web Crypto, and gets the same SubjectId every time"
  - "Given the configured Owner email and Owner SubjectId, when Fermata starts, then it checks that the email derives to that SubjectId and refuses to serve if not"
  - "Fermata's src/domain holds no IO, its shell makes no access decision of its own, and wrangler.jsonc has workers_dev and preview_urls false in every environment and no route at the top level"
security:
  - "Given the pepper secret, when Fermata imports it, then the key is non-extractable and exportKey fails"
  - "Given two environments, when the same email is derived in each, then the SubjectIds differ because each has its own pepper (D-46)"
  - "Given a Sign-in link record whose expiry or used flag was edited back, when the rule runs on the stored creation time and its own state, then it still refuses a used or expired link"
  - "Given any request, when Fermata logs or answers, then no email address, pepper or SubjectId input appears"
  - "Given the pepper or the Owner settings are missing, when Fermata starts, then it fails closed and serves nothing rather than falling back to a default"
tasks:
  - lifetime.rs in Counterpoint - Sign-in link state, Grant expiry by Subject kind, refresh allowed, config bounds; property tests
  - Fermata Worker package - src/domain and src/shell, wrangler.jsonc with env.staging and env.production, Vitest Workers pool
  - SubjectId derivation in the shell - pepper as a non-extractable HMAC key, Counterpoint's normalise_email and subject_from_digest
  - startup config check for lifetimes, pepper, Owner email and Owner SubjectId (INFRA-0003's environment config)
---

## Intent
Fermata exists as a Worker that turns a verified email into a Subject and knows how long a Sign-in link and a Grant may live, with those rules in Counterpoint so no lifetime or identity decision is made in TypeScript (D-24). It is the first Fermata story; the rest build on it.

## Interface

```rust
// crates/counterpoint/src/lifetime.rs (pure)
pub enum SubjectKind { Visitor, Owner }
pub struct Lifetimes { /* sign-in link, Access token, Grant per SubjectKind; from config */ }
pub fn check_lifetimes(config: &Lifetimes) -> Result<(), CounterpointError>;
pub enum LinkState { Usable, Used, Expired }
pub fn sign_in_link_state(created_at: UnixSeconds, used: bool, lifetime: u64, now: UnixSeconds) -> LinkState;
pub fn grant_expires_at(granted_at: UnixSeconds, kind: SubjectKind, l: &Lifetimes) -> UnixSeconds;
pub fn may_refresh(expires_at: UnixSeconds, now: UnixSeconds) -> bool;
```

## Notes
- The epic outlined FER-0001 as "policy in Counterpoint (CTR-0005)". The Scope policy, the Owner and Subject derivation rules went to CTR-0005 because Cadence, Overture and Motifs need them too; this story keeps the Fermata-only rules (lifetimes, Sign-in link state) and builds the Worker that uses both.
- Lifetimes follow OQ-03's default until it is answered and live in config, never as figures in the repo. The bounds `check_lifetimes` enforces are the plan's to propose (for example, a Sign-in link far shorter than a Grant).
- The pepper and the Owner email are secrets; the Owner SubjectId is config (D-06, D-104). Tests use testkit values.
- D-08's `fermata_core` is now Counterpoint (D-24).

## Out of scope
Storage (FER-0002), the OAuth provider and routes (FER-0004), the sign-in pages and email (FER-0003), and retention (FER-0010).
