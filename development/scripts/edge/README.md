# Edge checks

Checks the gate runs over `edge/`, beyond Oxlint (MOT-0001).

## `domain-imports.mjs`: the resolving domain-import check (FU-006)

`edge-lint` runs it for every `edge/workers/*` that has a `wrangler.jsonc`:

```sh
node development/scripts/edge/domain-imports.mjs edge edge/workers/motif-echo
```

A Worker's `src/domain/` may import, at runtime and as types, only files in that same `src/domain/` and in `edge/packages/counterpoint/src/` (that is, `@polyphony/counterpoint`), judged by where each import really resolves, not by its text (D-30):

- **Runtime.** It builds the Worker for production with wrangler's own bundler (`deploy --dry-run --env production --metafile`) and reads the import graph esbuild resolved, so tsconfig `paths`, package `imports`, `link:` dependencies and re-exports such as `../index.ts` are seen as they will deploy. A domain file may import nothing external (`cloudflare:*`, `node:*`).
- **Types.** Type-only imports are erased from the bundle, so it also reads TypeScript's own resolution (`tsc --explainFiles`): every file a domain file imports or references must be inside the same two roots.
- **Redirects.** `package.json` may not have an `imports` map or a `link:`, `file:` or path dependency, and `@polyphony/counterpoint` is `workspace:*`; `tsconfig.json` and every file it extends may not set `paths`, `baseUrl` or `rootDirs`. Both are read as plain JSON.

Oxlint's boundary rule (`edge/.oxlintrc.json`) still refuses any package but `@polyphony/counterpoint`, `cloudflare:*` and `node:*` by name, lint directives and dynamic imports in domain code.

**It needs `edge-wasm`'s output.** Bundling a Worker bundles Counterpoint's WASM, which `edge-wasm` builds (git-ignored). The gate runs `edge-wasm` before `edge-lint`; run alone, `check.sh --only edge-lint` fails with a message naming `edge-wasm` until `check.sh --only edge-wasm` has run once.

A directory under `edge/workers/` without a `wrangler.jsonc` is skipped here; the environments check refuses it.

## `bundle.mjs`: a Worker's production bundle

`dryRunBundle(edgeDir, workerDir, outDir, env)` runs `wrangler deploy --dry-run --env <env> --outdir --metafile` with the workspace's pinned wrangler. Nothing leaves the machine: a dry run uploads nothing, the child gets no `CLOUDFLARE_*` or `CF_*` variable, and metrics are off. It calls wrangler directly, not through the guard (`development/scripts/environments/wrangler.mjs`), because it never reaches Cloudflare. Worker tests use it to inspect their production bundle (FU-211).
