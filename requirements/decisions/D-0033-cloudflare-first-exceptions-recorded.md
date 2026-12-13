---
group: "2026-12-06 principles"
---

### D-33 Cloudflare first, exceptions recorded [PROPOSED 2026-12-06, applies P-4]
Compute, storage, auth, email, bot checks, AI and rate limiting use Cloudflare products (Workers, D1, KV, Durable Objects, Workers OAuth Provider, Email Service, Turnstile, Workers AI, Rate Limiting). Current exceptions, each with its reason: GitHub for source and CI (D-15: the code is public on GitHub, and hosted runners are free for public repos); Rust and wasm-bindgen as a language, not a service (D-24).
