# Architecture

Orientation for implementers. Stories win where they're more specific.

## Request path

```
AI client ──MCP + Bearer──▶ Cadence (stephengilboy.com/mcp)
                              │ 1. validateToken ──service binding──▶ Fermata   (audience = Cadence URL)
                              │ 2. counterpoint: tools visible to these Scopes
                              │ 3. sign ScopeClaims (aud = Motif)
                              ▼
                         ──service binding RPC──▶ Motif Worker (no route)
                                                   └ verify claims, check Tool's Scope, run core
Browser ──▶ Fermata /oauth/authorize: Turnstile → email → Sign-in link → consent → Grant
Browser ──▶ Overture /connect (Grants, revoke) and /chat (OQ-01)
```

## Repo layout

```
polyphony/
  AGENTS.md  GLOSSARY.md  README.md  CONTRIBUTING.md  LICENSE  LICENSE-CONTENT
  Cargo.toml  rust-toolchain.toml  clippy.toml  rustfmt.toml  .node-version
  requirements/   product.md  decisions.md  open-questions.md  development.md
  development/
    architecture.md  orchestrator.md  implementer-brief.md
    backlog/  readiness.md (generated)  epics/  stories/  pr-notes/  followups.md
    review/checklist.md
    scripts/  bootstrap.sh  check.sh  new-worktree.sh  review-and-merge.sh  backlog-lint.py  tests/
  crates/
    counterpoint/          contract, access policy and call rules: ids, Scope, ToolManifest, ScopeClaims,
                           visibility, routing, claim checks, grantable scopes (pure)
    counterpoint-wasm/     the one wasm-bindgen wrapper every Worker uses
    arpeggio-core/         rubric and ranking (pure)
    arpeggio-wasm/         its wrapper, for the Arpeggio Worker only
    antiphon-core/         Message validation, intake, priority policy, notification plan, retention (pure)
    antiphon-wasm/         its wrapper, for the Antiphon Worker only
    fugue-core/            Blocks, Responses, Disposition policy, featuring, Feed cursor, retention (pure)
    fugue-wasm/            its wrapper, for the Fugue Worker only
  edge/                    pnpm workspace
    packages/counterpoint/ wraps counterpoint-wasm + generated TS types (@polyphony/counterpoint)
    packages/testkit/      fakes for bindings, claim builders for tests
    packages/a11y-testkit/ Playwright + axe + screen reader checks for every registered page and view (D-121); tests only, never deployed
    workers/cadence/  workers/fermata/  workers/overture/
    workers/motif-echo/  workers/motif-tonic/  workers/motif-arpeggio/  workers/motif-antiphon/  workers/motif-fugue/
  infra/                   OpenTofu: DNS, Access, Turnstile, email, storage; roots staging, production, shared (D-47);
                           Workers' routes and bindings stay in each wrangler.jsonc
```

## Dependency rules

- Rust is used only where rules are dense (D-24). Pure crates (`counterpoint`, `arpeggio-core`, `antiphon-core`, `fugue-core`) have no IO, no async runtime, no clock reads (time is passed in), no randomness (passed in). They compile for `wasm32-unknown-unknown`.
- `antiphon-core` and `fugue-core` may depend on `counterpoint` in the same way.
- `arpeggio-core` may depend on `counterpoint` (its refused-character table, `SubjectId` and `ScopeSet`). Nothing depends on a core crate except its own wasm wrapper and tests.
- No access decision is made in TypeScript: visibility, routing, claim contents and checks, grantable Scopes are Counterpoint calls. Signatures themselves use native Web Crypto Ed25519 inside `@polyphony/counterpoint` (D-25).
- `counterpoint` depends on nothing in this repo.
- Workers depend on `@polyphony/counterpoint` (and Arpeggio on its own WASM). A Worker never imports another Worker's code; they talk only over bindings.
- Motifs in other repositories depend only on the Motif kit (D-405; not built yet).

## Contexts

Bounded contexts and their language are in D-31. Every Worker is a functional core (`src/domain/`) in an imperative shell (`src/shell/`), D-30.

| Context | Owns | Storage | Talks to |
| --- | --- | --- | --- |
| Counterpoint | The contract | none | none |
| Cadence | MCP protocol surface, Tool visibility, routing, claim signing, last-used writes, the Motif registry (each Motif's health, D-60) | its own SQLite-backed Durable Object, `MotifRegistry`, one per environment, bound as `REGISTRY` with no route: the registry snapshot, fed by a probe run every minute from a Cron Trigger that asks each bound Motif for its manifest (CAD-0006, D-390); the Health policy is deploy config (D-391); calls Fermata to record last-used | Fermata, every Motif |
| Fermata | Grants, Sign-in links, Subjects, Owner allowlist | OAuth library's KV namespace (Grants and tokens); D1 for Subjects, last-used and the audit log | Email Service, Turnstile |
| Tonic | Public profile answers | its own KV: signed, content-addressed Profile versions the Owner drafts and publishes through Tonic's Owner Tools (D-48, D-351) | none |
| Overture | Connection page, chat, Fugue's reading pages and feeds (D-117) | none of its own | Fermata, Cadence, Workers AI |
| Arpeggio | Boards: Rubrics, Options, Criterion scores, Visibility | its own D1; only the Owner writes, try-your-own calls store nothing (D-71, D-72) | none; never fetches |
| Antiphon | Messages, Triage, Vocabulary, Known and Blocked senders, Notifications | its own D1; a Queue for Triage and Notifications; a Durable Object counter for the triage cap and flood mode (D-93, D-97) | Workers AI (no Tools), Email Service bound to the Owner's address only (D-94); called by Fermata to forget a Subject (D-99) |
| Fugue | Posts, Notes, Responses, Reactions, Votes, Dispositions, muted senders | its own KV or R2 for signed Post versions and the Post index, published from a private content source (D-112); its own D1 for Notes, Responses, Reactions and Votes; a Queue for moderation; a Durable Object counter for the moderation cap (D-114) | Workers AI (no Tools, two models), Email Service bound to the Owner's address only (D-115); called by Fermata to forget a Subject (D-118) |

IDs cross context boundaries; aggregates don't.

## State

No event sourcing in v1 (D-26). A Grant's state is the OAuth library's record; Fermata keeps an append-only audit log (`granted`, `refreshed`, `revoked`, `expired`) beside it for the Owner's view and the connection page, and a last-used row per Grant written at most once a minute. Arpeggio's Boards are plain rows; its scores are recomputed by the pure core.

## Testing

Pure crates: unit and property tests. Workers: Vitest's Workers pool with real local D1, KV, Durable Objects and service bindings. Fakes only for Turnstile, Email Sending and Workers AI (D-27); Antiphon's Triage tests and Fugue's moderation tests use a fake model that returns attacker-chosen JSON.
