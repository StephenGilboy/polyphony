# The Motif template

Every Motif starts here (MOT-0001). Echo (`edge/workers/motif-echo`) is this template rendered for `echo` plus Echo's own Tools, and a test in Echo renders the template again and checks that the shared files are still identical.

```sh
node development/templates/motif/new-motif.mjs <motif id>      # e.g. long_term
cd edge && pnpm install
```

The id is a Motif id (D-17: `[a-z][a-z0-9_]*`; `cadence` is reserved). The Worker goes to `edge/workers/motif-<id with - for _>`. Then follow `development/scripts/environments/README.md` (the gate checks it) and write the story's tests first.

## What a call does

Cadence calls `call(signedClaims, tool, argsJson)` over a service binding; Motifs have no routes and no workers.dev (D-02, D-44). The shell (`src/shell/motif.ts`) runs, reading the clock once:

1. **Shape.** Three strings, arguments at most 64 KiB of UTF-8, else `invalid_arguments`. This needs no claims and reveals only the bound.
2. **Environment and configuration.** Only `POLYPHONY_ENVIRONMENT` exactly `local` or `staging` is served: anything else, a missing value included, refuses every call. The issuer and verifying keys must load, else every call is refused.
3. **Claims.** Counterpoint's `verifyClaims` for this Motif (signature, issuer, audience, time), else refused.
4. **Authorization.** Counterpoint's `authorizeCall` against the Motif's own manifest: a Tool the manifest doesn't list is `not_found` (only ever after valid claims), any other refusal is refused.
5. **Arguments**, else `invalid_arguments`; then the Tool runs.

It logs exactly one JSON line per call: `request_id`, `subject`, `grant_id` (from verified claims, else null), `motif`, `tool` (only when it is one of the Motif's Tools), `outcome`, `reason` (on a refusal: Counterpoint's error type or the configuration problem's name), `kid` (only on `UnknownKey`) and `duration_ms`. Never the claims string, argument text, the issuer or a key.

## The no-oracle rule

A Motif answers `not_found` only when Counterpoint says the Tool isn't in its manifest, and only after the claims verified. Every other refusal is the same `{"kind":"err","code":"internal","message":"refused"}`, whatever the reason: a caller can never tell `ScopeNotGranted` from a bad signature, an expired claim or a missing configuration. The reason goes only to the log. FU-332 may give refusals their own Contract code; whatever it adds must cover every refusal other than an unlisted Tool alike, so it can't undo D-196 (CTR-0005). Who may call what is Counterpoint's decision (D-24): a Motif never branches on a Scope, a Subject or a reason.

## Configuration

| Name | What | Where it comes from |
| --- | --- | --- |
| `POLYPHONY_ENVIRONMENT` | `local`, `staging` or `production` | `wrangler.jsonc` vars, per level |
| `CADENCE_ISSUER` | Cadence's MCP URL in this environment | deploy config (D-104), never committed |
| `CADENCE_VERIFYING_KEYS` | a JWK Set of Cadence's Ed25519 public keys, each with a `kid`: `{"keys":[{"kty":"OKP","crv":"Ed25519","kid":"...","x":"..."}]}` | deploy config, a var or a secret, never committed |

The key set is refused whole if it holds any member besides `kty`, `crv`, `kid` and `x` (a private `d` above all), another key type or curve, a `kid` outside `[a-z0-9-]{1,32}`, the same `kid` twice, or an `x` that isn't 32 bytes of base64url; Counterpoint then judges the keys themselves. The keys a Motif trusts come only from this configuration, never from a call. Until the deploy delivers the issuer and keys (FU-331), every call is refused, which is safe; a required-secret declaration that makes the deploy itself fail while one is missing is FU-334 (FU-270).

For `wrangler dev`, put the two values in `.dev.vars` in the Worker's directory, with keys you made yourself (never the testkit's, never real ones). Never commit it; the guard refuses to deploy while one exists. The tests bind the testkit's keys in `vitest.config.ts` only.

## What is generic, and what is the Motif's

Generic (identical in every Motif except for its names; Echo's test checks the template against Echo): `package.json`, `tsconfig.json`, `vitest.config.ts`, `wrangler.jsonc`, `src/index.ts`, `src/shell/*`, `src/domain/call.ts`, `src/domain/config.ts`, `test/helpers.ts`, `test/config.test.ts`, `test/env/*` and `test/node/bundle.test.ts`. A change to one of them is made in the template and in every Motif at once. Pulling the shell into a shared package when the second Motif lands is FU-333.

The Motif's own: `src/domain/manifest.ts` (its Tools and Scopes), `src/domain/args.ts` (each Tool's arguments, as its input schema says), `src/domain/tools.ts` (what each Tool does) and `test/domain.test.ts`. Everything that decides is a pure function in `src/domain/` (D-30); `edge-lint` checks that domain code imports only domain code and `@polyphony/counterpoint`, as they really resolve (`development/scripts/edge/README.md`).

## The tests every Motif keeps

- the generic ones above: configuration and environment refusals, the no-oracle mapping, production refusing every call over a real binding, local serving, and the production bundle holding no test material and Wrangler's own reading of `wrangler.jsonc`;
- its own, written first: one or more per acceptance line and per security line (D-32, D-35), through a real service binding (`binding("<Name>Motif")` in `test/helpers.ts`), plus a log test like Echo's `test/log.test.ts` (one line per call; never the claims, argument text or a key), a one-call test like its `test/one-call.test.ts` (claims signed for one call are refused beside any other, D-409) and a no-leak test like its `test/no-leak.test.ts` (a thrown error logs its class only, through `@polyphony/logging`).
