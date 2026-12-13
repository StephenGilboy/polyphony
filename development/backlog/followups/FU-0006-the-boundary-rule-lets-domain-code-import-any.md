---
id: FU-006
picked_up_by: "The first story that adds a Worker (CTR-0003 or MOT-0001)"
status: "closed: MOT-0001 (PR #52) adds `development/scripts/edge/domain-imports.mjs`, run by `edge-lint` for every `edge/workers/*`: runtime imports as wrangler's production bundle resolves them (metafile), type-only imports as TypeScript resolves them (`--explainFiles`), and no tsconfig `paths`/`baseUrl`/`rootDirs`, package `imports` or `link:`/`file:` dependency; Wrangler `rules` are not allowed by the environments checker yet, so the first story that allows them extends this check"
---

The boundary rule lets domain code import any relative path that doesn't name `shell` or `node_modules`, so `../index.ts` (a shell entry that re-exports `cloudflare:workers`) passes. Proposed: domain code may import only files inside its own `src/domain/` and an explicit package allowlist (`@polyphony/counterpoint`), checked by resolving each import path, not by matching its text, including package-name redirects (tsconfig `paths`, a wrangler `alias`, `link:` dependencies) and the `@polyphony/counterpoint` package itself. The same resolver should cover Wrangler `rules` (custom module types) when a Worker adds any; the gate already refuses upper-case source extensions such as `.TS` and any tracked `node_modules/` path.
