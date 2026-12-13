---
group: ""
---

### D-01 Rust for every rule, TypeScript only at the edge [CARRIED]
Logic lives in Rust crates (edition 2024, pinned toolchain, `unsafe_code = "forbid"`, clippy `unwrap_used`/`expect_used` denied outside tests). TypeScript appears only in Cloudflare Workers.
*Why:* strong types guide agents through the compiler.
