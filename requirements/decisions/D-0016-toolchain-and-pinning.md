---
group: ""
---

### D-16 Toolchain and pinning [CARRIED]
Cargo workspace, edition 2024, resolver 3, toolchain pinned in `rust-toolchain.toml`; every Rust dependency declared once in `[workspace.dependencies]`; pnpm with `savePrefix: ''`; TypeScript strict with `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`; Vitest with the Workers pool; tool versions in `development/toolchain.versions`; Docker toolchain image.
