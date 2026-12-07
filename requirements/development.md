# Development standards

Read before any story. These standards apply the four principles at the top of `requirements/decisions.md`: functional core, domain-driven design, behaviour-style TDD, Cloudflare first.

## Structure (D-30, D-31)
- Every Worker: `src/domain/` is pure (no IO, no `cloudflare:*`, no SDK imports, no clock or randomness), `src/shell/` does the IO. The shell reads, calls the domain, writes. Oxlint's `no-restricted-imports` enforces the split (D-45; ESLint until typescript-eslint supports TypeScript 7).
- Data is immutable: `readonly` types in TS; no shared mutable state in Rust beyond what a function owns.
- Errors are values: `Result` in Rust, discriminated unions in TS. Throw only for bugs.
- Names come from the Glossary entry for the story's bounded context.

## Rust
- Edition 2024, toolchain from `rust-toolchain.toml`. `unsafe_code = "forbid"`. Clippy `-D warnings` with `unwrap_used`, `expect_used`, `panic` denied outside tests (`clippy.toml`).
- Every dependency once in `[workspace.dependencies]`, exact version. A story that adds one says why in its PR notes.
- Newtypes for every id and unit. No bare `String`/`u64` across a crate boundary.
- One `thiserror` enum per crate. No `anyhow` in libraries.
- Every public item has a doc comment in Glossary words; key functions have doc tests.
- Time, randomness and keys are parameters, never ambient.

## TypeScript
- `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`. Handlers `satisfies ExportedHandler<Env>` or extend `WorkerEntrypoint<Env>`.
- Results as discriminated unions. `Map` for lookups keyed by untrusted input.
- Wire types are generated from Rust (schemars → JSON Schema → TS); `gen:check` fails on drift. Never hand-write a type that crosses the contract.
- No access decision in TS (D-03 as narrowed by D-24). Glue logic in TS is fine and is tested in TS.

## Tests
- Acceptance tests first, committed failing. Each pins one behaviour from an acceptance line and is named for it in domain words: TS `describe(<context and situation>)` / `it(<outcome>)`, Rust `given_..._when_..._then_...`. Given/When/Then where it fits (D-32). No coverage targets.
- Stories at a trust boundary also have `security:` scenarios written from the attacker's side (D-35). Their tests are grouped (`describe("security: ...")`, Rust `mod security`) and written first like the rest.
- No network in tests. Workers are tested with Vitest's Workers pool against real local D1, KV, Durable Objects and service bindings; only Turnstile, Email Sending and Workers AI are faked (D-27). Tests never read real secrets.
- Property tests (proptest) for every invariant in Counterpoint and Arpeggio (D-70): scope intersection, claim round-trips, signature tamper detection, scoring monotonicity, tier dominance and ranking determinism.
- Security refusals are tested one by one: missing token, wrong audience, expired, revoked, wrong Scope, tampered claim, wrong Motif, replayed Sign-in link.

## Logging
- One JSON log line per request: `request_id`, `subject` (SubjectId, never email), `grant_id`, `motif`, `tool`, `outcome`, `duration_ms`. A test proves tokens, emails and keys never appear.

## Git
- One story = one branch `story/<ID>-<slug>` = one worktree = one PR. The plan (`development/backlog/plans/<ID>.md`) is the first commit, then tests, then code (D-41).
- Commits `<type>(<ID>): <what>`, type in plan, backlog, test, feat, fix, refactor, docs, chore. No "wip". These are branch commits; nothing is committed to `main` directly.
- Every PR is squash-merged into one commit on `main`, with a message from `development/merge-message-template.md` (D-43). Story PRs merge only through `review-and-merge.sh`, which writes that message.
- No force pushes to main. Never disable or cancel CI.

## Secrets
- `wrangler.jsonc` holds bindings and non-secret vars only. Secrets are set with `wrangler secret put` by Stephen. The gate runs a secret scanner over the diff.
