# Edge checks

Checks the gate runs over `edge/`, beyond Oxlint (MOT-0001).

## `domain-imports.mjs`: the resolving domain-import check (FU-006)

`edge-lint` runs it for every `edge/workers/*` that has a `wrangler.jsonc`:

```sh
node development/scripts/edge/domain-imports.mjs edge edge/workers/motif-echo
```

A Worker's `src/domain/` may import, at runtime and as types, only files in that same `src/domain/`, in `edge/packages/counterpoint/src/` (that is, `@polyphony/counterpoint`) in `edge/packages/fugue/src/` (`@polyphony/fugue`, FUG-0002) and in `edge/packages/tonic/src/` (`@polyphony/tonic`, TON-0002; plain TypeScript, so no WASM build is required for it), and in `edge/packages/motif/src/domain/` (`@polyphony/motif/domain`, KIT-0002; the rest of that package is shell code), judged by where each import really resolves, not by its text (D-30):

- **Runtime.** It builds the Worker for production with wrangler's own bundler (`deploy --dry-run --env production --metafile`) and reads the import graph esbuild resolved, so tsconfig `paths`, package `imports`, `link:` dependencies and re-exports such as `../index.ts` are seen as they will deploy. A domain file may import nothing external (`cloudflare:*`, `node:*`).
- **Types.** Type-only imports are erased from the bundle, so it also reads TypeScript's own resolution (`tsc --explainFiles`): every file a domain file imports or references must be inside the same roots. A deep import such as `@polyphony/tonic/src/domain/json.ts` doesn't resolve at all (the package exports only its entry), so it is refused too.
- **Redirects.** `package.json` may not have an `imports` map or a `link:`, `file:` or path dependency, and `@polyphony/counterpoint`, `@polyphony/fugue`, `@polyphony/tonic` and `@polyphony/motif` are `workspace:*`; `tsconfig.json` and every file it extends may not set `paths`, `baseUrl` or `rootDirs`. Both are read as plain JSON.

**No copy of the call pipeline (KIT-0002).** For a Motif's Worker (`edge/workers/motif-*`) it also refuses any file in `src/` that names Counterpoint's `verifyClaims` or `authorizeCall`, in a comment too. Only `@polyphony/motif` checks a call, so a fix to the check is made once. A Motif gives the package its definition instead: see `edge/packages/motif/README.md`.

Oxlint's boundary rule (`edge/.oxlintrc.json`) still refuses any package but `@polyphony/counterpoint`, `@polyphony/fugue`, `@polyphony/tonic`, `@polyphony/motif/domain`, `cloudflare:*` and `node:*` by name, lint directives and dynamic imports in domain code.

**It needs `edge-wasm`'s output.** Bundling a Worker bundles Counterpoint's and Fugue's WASM, which `edge-wasm` builds (git-ignored). The gate runs `edge-wasm` before `edge-lint`; run alone, `check.sh --only edge-lint` fails with a message naming the missing build and `edge-wasm` until `check.sh --only edge-wasm` has run once.

A directory under `edge/workers/` without a `wrangler.jsonc` is skipped here; the environments check refuses it.

## `bundle.mjs`: a Worker's production bundle

`dryRunBundle(edgeDir, workerDir, outDir, env)` runs `wrangler deploy --dry-run --env <env> --outdir --metafile` with the workspace's pinned wrangler. Nothing leaves the machine: a dry run uploads nothing, the child gets no `CLOUDFLARE_*` or `CF_*` variable, and metrics are off. It calls wrangler directly, not through the guard (`development/scripts/environments/wrangler.mjs`), because it never reaches Cloudflare. Worker tests use it to inspect their production bundle (FU-211).

## `test-limit-check.mjs`: workerd tests have a 20 s limit (FU-940)

`edge-lint` runs it over every script file in `edge/` that imports `@cloudflare/vitest-plugin`, whatever its name or folder. Each project that uses `cloudflareTest(...)` must set `testTimeout` to 20,000 or more: a project's first test pays workerd's cold start, which passes Vitest's 5 s default on a busy runner (FU-500). It reads the files as text, because loading some of them builds other Workers, so write the project in the shape it can read:

```ts
{ plugins: [cloudflareTest({ ... })], test: { name, include, testTimeout: 20_000 } }
```

A `cloudflareTest(...)` call in any other shape is refused. `{ ...project, test: { ... } }` needs the limit in its own `test` too, because that replaces the project's. The check doesn't follow a project reused another way, such as `{ plugins: project.plugins, test: { ... } }`, `{ ...project, test }`, `mergeConfig`, or a change to a project imported from another file. Those can lose the limit unseen, so write such a project out in full.
