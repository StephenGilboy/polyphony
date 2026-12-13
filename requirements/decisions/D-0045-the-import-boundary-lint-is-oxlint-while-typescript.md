---
group: "2026-12-06 build"
---

### D-45 The import-boundary lint is Oxlint, while typescript-eslint can't run on TypeScript 7 [DECIDED 2026-12-06 by Stephen, amends the ESLint line in `requirements/development.md`]
The D-30 rule (`src/domain/` imports nothing from `src/shell/`, `cloudflare:*`, `node:*` or any SDK) is enforced by Oxlint's `no-restricted-imports`, pinned exactly in `edge/package.json` and run by the gate (PLAT-0002). Oxlint parses TypeScript itself, implements ESLint's rule with patterns and per-path overrides, and ships prebuilt binaries with no install scripts.
*Why:* typescript-eslint 8.74.0 (current on 2026-12-06) supports only TypeScript below 6.1, and TypeScript 7.0.2 (PLAT-0001's pin) no longer exports the compiler API it uses, so ESLint could only parse our code with a second, older TypeScript beside 7.0.2.
*Alternative:* ESLint with typescript-eslint and `typescript@6.0.3` forced for the parser (rejected: two TypeScripts, and the lint parses differently from the compiler).
*Revisit:* when typescript-eslint supports TypeScript 7, or if we need a rule Oxlint lacks.
